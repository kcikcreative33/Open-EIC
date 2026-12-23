// Open EIC - the local server. No dependencies: Node's own http.
//   * serves the editor (/) and the read-only phone view (/view)
//   * keeps each project as a JSON file in data/projects
//   * pushes every save to open views over Server-Sent Events, live
// Editing is allowed from this computer only; anyone else on the LAN can
// look but not change (set OFP_ALLOW_REMOTE_EDIT=1 to lift that).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { applyPatch } from './public/shared.js';
import { createAuth, MIN_PASSWORD, cookieHeader, clearCookieHeader, generatePassword } from './auth.js';
import { createActivity, summarizeChange } from './activity.js';
import { createChat } from './chat.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(ROOT, 'public');
const DATA = process.env.OFP_DATA || path.join(ROOT, 'data');
const PROJ = path.join(DATA, 'projects');
const TRASH = path.join(DATA, 'trash');
const STATE = path.join(DATA, 'state.json');
const PORT = parseInt(process.env.PORT, 10) || 8640;
const HOST = process.env.HOST || '0.0.0.0';
const REMOTE_EDIT = process.env.OFP_ALLOW_REMOTE_EDIT === '1';
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

const PUBLIC_URL = (process.env.OFP_PUBLIC_URL || '').replace(/\/+$/, '');
const TRUST_PROXY = process.env.OFP_TRUST_PROXY === '1';

fs.mkdirSync(PROJ, { recursive: true });
fs.mkdirSync(TRASH, { recursive: true });
// Optional login (OFP_ADMIN_PASSWORD) and the activity log: see auth.js.
const AUTH = createAuth({ dataDir: DATA });
const LOG = createActivity(path.join(DATA, 'logs'));
const CHAT = createChat(path.join(DATA, 'chat'));

const MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
    '.webmanifest': 'application/manifest+json',
};

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const fileOf = id => path.join(PROJ, `${id}.json`);

function readJSON(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJSON(file, obj) {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, file);
}

// What the shows list needs from each file (its name and when it was saved), kept until the
// file changes, so listing the shows does not read and parse every show every time.
const metaCache = new Map();
const stampOf = st => `${st.ino}:${st.mtimeMs}:${st.size}`;
function projectMeta(id) {
    let st; try { st = fs.statSync(fileOf(id)); } catch { metaCache.delete(id); return null; }
    const stamp = stampOf(st), hit = metaCache.get(id);
    if (hit && hit.stamp === stamp) return hit.meta;
    const p = readJSON(fileOf(id), null);
    const meta = p && { id, name: p.name || id, updated: p.updated || null };
    metaCache.set(id, { stamp, meta });
    return meta;
}
function listProjects() {
    return fs.readdirSync(PROJ).filter(f => f.endsWith('.json')).map(f => projectMeta(f.slice(0, -5)))
        .filter(Boolean).sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
}

// A show as the text sent to the browser (compact, and gzipped once), kept until its file
// changes: the show is read and compressed once per save, however many screens ask for it.
const textCache = new Map();
function projectText(id) {
    let st; try { st = fs.statSync(fileOf(id)); } catch { textCache.delete(id); return null; }
    const stamp = stampOf(st), hit = textCache.get(id);
    if (hit && hit.stamp === stamp) return hit;
    const p = readJSON(fileOf(id), null);
    if (!p) return null;
    const ent = { stamp, text: JSON.stringify(p), gz: null };
    textCache.delete(id); textCache.set(id, ent);
    while (textCache.size > 6) textCache.delete(textCache.keys().next().value);   // the few open shows only
    return ent;
}

function getState() { return readJSON(STATE, { activeId: null }); }
function setActive(id) { writeJSON(STATE, { ...getState(), activeId: id }); }
function activeId() {
    const s = getState();
    if (s.activeId && fs.existsSync(fileOf(s.activeId))) return s.activeId;
    const first = listProjects()[0];
    return first ? first.id : null;
}

function newId(name) {
    const slug = String(name || 'show').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'show';
    return `${slug}-${crypto.randomBytes(3).toString('hex')}`;
}

function lanUrls() {
    const out = [];
    for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
        for (const a of addrs || []) {
            if (a.family === 'IPv4' && !a.internal) out.push({ iface: name, url: `http://${a.address}:${PORT}` });
        }
    }
    return out;
}

// ---- live updates -------------------------------------------------------
const clients = new Set();
// Who has the app open right now: one entry per signed-in name, sent to every
// editor and viewer whenever someone arrives or leaves (a patch-only link is
// listed, but is not told who else is here).
function presence() {
    if (!AUTH.enabled) return;   // no logins, nobody to name
    const seen = new Map();
    for (const res of clients) {
        const s = res.sess;
        if (!s || !s.name) continue;
        const k = `${s.role}|${s.name}`;
        const e = seen.get(k) || { name: s.name, role: s.role, n: 0 };
        e.n += 1; seen.set(k, e);
    }
    const line = `data: ${JSON.stringify({ type: 'presence', who: [...seen.values()] })}\n\n`;
    for (const res of clients) if (!(res.sess && res.sess.role === 'patch')) res.write(line);
}
function broadcast(event) {
    const line = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of clients) {
        const s = res.sess;
        // A patch-only session hears about its own show and nothing else.
        if (s && s.role === 'patch' && !(event.type === 'project' && event.id === s.show)) continue;
        res.write(line);
    }
}
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 20000).unref();

// ---- helpers --------------------------------------------------------------
const GZIP_MIN = 1400;      // under about one packet, compressing costs more than it saves
const wantsEnc = (req, enc) => new RegExp(`\\b${enc}\\b`).test(String(req.headers['accept-encoding'] || ''));
function send(res, code, body, type = 'application/json') {
    const data = type === 'application/json' ? JSON.stringify(body) : body;
    sendText(res, code, data, type);
}
function sendText(res, code, data, type, gz) {
    const h = { 'Content-Type': type, 'Cache-Control': 'no-store', Vary: 'Accept-Encoding' };
    if (res.gzipOk && data && data.length >= GZIP_MIN) {
        h['Content-Encoding'] = 'gzip';
        res.writeHead(code, h);
        return res.end(gz || zlib.gzipSync(data, { level: 6 }));
    }
    res.writeHead(code, h);
    res.end(data);
}
function readBody(req, limit = 8 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
        let size = 0; const chunks = [];
        req.on('data', c => {
            size += c.length;
            if (size > limit) { reject(new Error('too large')); req.destroy(); return; }
            chunks.push(c);
        });
        req.on('end', () => {
            try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
            catch { reject(new Error('bad json')); }
        });
        req.on('error', reject);
    });
}
function isLocal(req) {
    const a = req.socket.remoteAddress || '';
    return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}
function clientIp(req) {
    if (TRUST_PROXY) {
        const f = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
        if (f) return f;
    }
    return req.socket.remoteAddress || '';
}
// The same baseline the LED calculator site uses: no framing, no content
// sniffing, a tight referrer, and a content policy. The pages use small inline
// scripts and styles, hence 'unsafe-inline'; nothing loads from another site.
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
function securityHeaders(req, res) {
    // only the tutorial may be framed (by itself, to show a phone a 16:10 screen)
    const own = (req.url || '').split('?')[0] === '/tutorial';
    res.setHeader('X-Frame-Options', own ? 'SAMEORIGIN' : 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy', own ? CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'") : CSP);
    if (isSecure(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}
function isSecure(req) {
    return process.env.NODE_ENV === 'production' || (TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https') || PUBLIC_URL.startsWith('https://');
}
function redirect(res, to) {
    res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' });
    res.end();
}
const canEdit = s => !!s && (s.role === 'admin' || s.role === 'crew');
// Pages and files that never need a login (the login page itself).
// The tutorial is a sandbox (a made-up show kept in the page, nothing saved
// or read from the server), so it and the app's own files it runs on are open.
const OPEN_FILES = new Set(['/login', '/login.html', '/app-icon.png', '/icon.svg',
    '/tutorial', '/tutorial.html', '/tutorial.js', '/tutorial.css',
    '/app.js', '/app.css', '/render.js', '/shared.js', '/patchui.js', '/plan.js', '/vendor/qrcode.js']);
// Pages a patch-only session may not open.
const NO_PATCH_PAGES = new Set(['/', '/index.html', '/view', '/view/', '/view.html', '/admin', '/admin.html']);

// The app's own files, read once and kept (with their gzip and brotli forms and an ETag) until the
// file changes on disk, so a page load is a few 304s, not a read, and a first load is a third the size.
const TEXTUAL = new Set(['.html', '.js', '.css', '.json', '.svg', '.webmanifest']);
const staticCache = new Map();
function staticEntry(file, rel) {
    let st; try { st = fs.statSync(file); } catch { return null; }
    if (!st.isFile()) return null;
    const stamp = stampOf(st), hit = staticCache.get(file);
    if (hit && hit.stamp === stamp) return hit;
    let buf; try { buf = fs.readFileSync(file); } catch { return null; }
    if (rel === 'tutorial.html') buf = Buffer.from(buf.toString().replace('__VERSION__', VERSION));
    const ext = path.extname(file);
    const ent = { stamp, buf, type: MIME[ext] || 'application/octet-stream', etag: `"${crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20)}"`,
        packable: TEXTUAL.has(ext) && buf.length >= GZIP_MIN, br: null, gz: null };
    staticCache.set(file, ent);
    return ent;
}
function serveStatic(req, res, pathname) {
    const routes = { '/tutorial': 'tutorial.html', '/': 'index.html', '/view': 'view.html', '/view/': 'view.html', '/patch': 'patch.html', '/patch/': 'patch.html', '/view/patch': 'patch.html', '/login': 'login.html', '/admin': 'admin.html' };
    const rel = routes[pathname] || pathname.replace(/^\/+/, '');
    const file = path.normalize(path.join(PUB, rel));
    if (!file.startsWith(PUB + path.sep)) return send(res, 403, { error: 'forbidden' });
    const ent = staticEntry(file, rel);
    if (!ent) return send(res, 404, { error: 'not found' });
    // no-cache means "ask each time", and the ETag makes asking cheap: a file that has not changed is a 304
    const h = { 'Content-Type': ent.type, 'Cache-Control': 'no-cache', ETag: ent.etag, Vary: 'Accept-Encoding' };
    if (String(req.headers['if-none-match'] || '').split(',').some(t => t.trim() === ent.etag || t.trim() === `W/${ent.etag}`)) {
        res.writeHead(304, h); return res.end();
    }
    let body = ent.buf;
    if (ent.packable && wantsEnc(req, 'br')) {
        h['Content-Encoding'] = 'br';
        body = ent.br || (ent.br = zlib.brotliCompressSync(ent.buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: ent.buf.length } }));
    } else if (ent.packable && wantsEnc(req, 'gzip')) {
        h['Content-Encoding'] = 'gzip';
        body = ent.gz || (ent.gz = zlib.gzipSync(ent.buf, { level: 9 }));
    }
    h['Content-Length'] = body.length;
    res.writeHead(200, h);
    res.end(body);
}

// ---- routes ---------------------------------------------------------------
async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const m = p.match(/^\/api\/projects\/([^/]+)$/);
    const writing = req.method !== 'GET' && req.method !== 'HEAD';
    const ip = clientIp(req);
    securityHeaders(req, res);
    res.gzipOk = wantsEnc(req, 'gzip');

    // ---- who is this? -----------------------------------------------------
    // With login on, a signed cookie says. With it off (the Mac app, a show
    // network) this computer is the admin and everyone else on the LAN may
    // look and mark patches, as before.
    const sess = AUTH.enabled ? AUTH.session(req)
        : { role: (REMOTE_EDIT || isLocal(req)) ? 'admin' : 'viewer', name: 'local', show: null };
    const note = (type, extra = {}) => LOG.log({ type, actor: sess ? sess.name : null, role: sess ? sess.role : null, ip, ...extra });

    if (p === '/healthz') return send(res, 200, 'ok', 'text/plain');
    if (p === '/api/auth/session' && req.method === 'GET') {
        return send(res, 200, { enabled: AUTH.enabled, authenticated: !!sess, role: sess ? sess.role : null, name: sess ? sess.name : null, show: sess ? sess.show : null });
    }
    if (p === '/api/auth/login' && req.method === 'POST') {
        const body = await readBody(req, 4096);
        const r = await AUTH.login({ name: body.name, password: body.password, show: ID_RE.test(body.show || '') ? body.show : null, ip });
        if (!r.ok) {
            LOG.log({ type: 'auth.fail', actor: String(body.name || '').slice(0, 40), role: null, ip, show: body.show || null, summary: r.error });
            return send(res, r.status, { error: r.error });
        }
        LOG.log({ type: 'auth.login', actor: r.name, role: r.role, ip, show: r.show });
        res.setHeader('Set-Cookie', cookieHeader(r.cookie, isSecure(req)));
        return send(res, 200, { role: r.role, name: r.name, show: r.show });
    }
    if (p === '/api/auth/logout' && req.method === 'POST') {
        if (sess && AUTH.enabled) note('auth.logout', { show: sess.show });
        res.setHeader('Set-Cookie', clearCookieHeader(isSecure(req)));
        return send(res, 200, { ok: true });
    }

    if (p === '/tutorial/' && req.method === 'GET') return redirect(res, '/tutorial');
    // ---- the gate -----------------------------------------------------------
    if (AUTH.enabled) {
        if (!sess) {
            if (req.method === 'GET' && OPEN_FILES.has(p)) return serveStatic(req, res, p === '/login' ? '/login.html' : p);
            const wantsPage = req.method === 'GET' && !p.startsWith('/api/') && p !== '/events' && String(req.headers.accept || '').includes('text/html');
            if (wantsPage) {
                // A patch link goes straight to that show's password box.
                return redirect(res, `/login?next=${encodeURIComponent(p + url.search)}`);
            }
            return send(res, 401, { error: 'Sign in required.' });
        }
        // Another website's page can't make a signed-in browser change anything.
        const origin = req.headers.origin;
        if (writing && origin && (() => { try { return new URL(origin).host !== req.headers.host; } catch { return true; } })()) {
            return send(res, 403, { error: 'Cross-site request refused.' });
        }
    }
    if (p === '/login' || p === '/login.html') {
        return AUTH.enabled ? redirect(res, '/') : serveStatic(req, res, '/login.html');
    }

    // Patch-only sessions: one show, phone patch mode, nothing else.
    if (sess && sess.role === 'patch') {
        const own = `/api/projects/${sess.show}`;
        const okRoute = (req.method === 'GET' && (p === '/events' || p === '/api/active' || p === '/api/info' || p === own || p === `/p/${sess.show}`))
            || (req.method === 'POST' && p.startsWith(`${own}/patch/`))
            || (req.method === 'GET' && !p.startsWith('/api/') && !NO_PATCH_PAGES.has(p) && !p.startsWith('/p/') && p !== '/patch');
        if (p === '/patch' || (req.method === 'GET' && NO_PATCH_PAGES.has(p))) return redirect(res, `/p/${sess.show}`);
        if (!okRoute) return send(res, 403, { error: 'Patch access is for one show only.' });
    }
    // Patch mode pages: /p/<show> (a link to give out) and /patch (whatever show is open).
    if (req.method === 'GET' && (p === '/patch' || p === '/patch/') && AUTH.enabled && sess) {
        const id = activeId();
        return id ? redirect(res, `/p/${id}`) : send(res, 404, { error: 'No show is open.' });
    }
    if (req.method === 'GET' && /^\/p\/[^/]+\/?$/.test(p)) return serveStatic(req, res, '/patch');

    // ---- admin: activity log and who can patch --------------------------------
    if (p === '/admin' || p === '/admin.html' || p.startsWith('/api/admin/')) {
        if (!sess || sess.role !== 'admin') {
            return p.startsWith('/api/') ? send(res, 403, { error: 'Admin only.' }) : redirect(res, '/');
        }
        if (p === '/admin' || p === '/admin.html') return serveStatic(req, res, '/admin.html');
        if (p === '/api/admin/logs' && req.method === 'GET') {
            const q = Object.fromEntries(url.searchParams);
            return send(res, 200, LOG.read({ limit: q.limit, actor: q.actor, type: q.type, show: q.show, q: q.q }));
        }
        if (p === '/api/admin/access' && req.method === 'GET') {
            return send(res, 200, {
                loginOn: AUTH.enabled, crewLogin: AUTH.hasCrew(), logins: AUTH.roleInfo(), publicUrl: PUBLIC_URL || null,
                shows: listProjects().map(s => ({ ...s, patch: AUTH.patchInfo(s.id) })),
            });
        }
        const am = p.match(/^\/api\/admin\/access\/([^/]+)$/);
        if (am && ID_RE.test(am[1]) && req.method === 'POST') {
            if (!AUTH.enabled) return send(res, 400, { error: 'Turn on login first (set OFP_ADMIN_PASSWORD).' });
            if (!fs.existsSync(fileOf(am[1]))) return send(res, 404, { error: 'no such show' });
            const body = await readBody(req, 4096);
            const pw = body.password ? String(body.password) : generatePassword();
            if (pw.length < MIN_PASSWORD) return send(res, 400, { error: `Use at least ${MIN_PASSWORD} characters.` });
            await AUTH.setPatchPassword(am[1], pw);
            note('access.patch-set', { show: am[1], summary: 'patch password set (everyone signed in to this show is signed out)' });
            return send(res, 200, { id: am[1], password: pw, path: `/p/${am[1]}`, link: PUBLIC_URL ? `${PUBLIC_URL}/p/${am[1]}` : null });
        }
        if (am && ID_RE.test(am[1]) && req.method === 'DELETE') {
            const had = AUTH.clearPatchPassword(am[1]);
            if (had) note('access.patch-revoke', { show: am[1], summary: 'patch access turned off' });
            return send(res, 200, { id: am[1], revoked: had });
        }
        const lm = p.match(/^\/api\/admin\/passwords\/(admin|crew)$/);
        if (lm && (req.method === 'POST' || req.method === 'DELETE')) {
            if (!AUTH.enabled) return send(res, 400, { error: 'Turn on login first (set OFP_ADMIN_PASSWORD).' });
            const role = lm[1];
            let pw = null;
            if (req.method === 'POST') {
                const body = await readBody(req, 4096);
                pw = body.password ? String(body.password) : generatePassword();
                if (pw.length < MIN_PASSWORD) return send(res, 400, { error: `Use at least ${MIN_PASSWORD} characters.` });
                await AUTH.setRolePassword(role, pw);
                note('access.password-set', { summary: `${role} password changed (everyone signed in as ${role} is signed out)` });
            } else {
                AUTH.clearRolePassword(role);
                note('access.password-reset', { summary: `${role} password set back to the server setting` });
            }
            // Changing the admin password signs out this browser too; keep this admin in.
            if (role === 'admin') {
                const c = AUTH.issue({ role: 'admin', name: sess.name });
                if (c) res.setHeader('Set-Cookie', cookieHeader(c, isSecure(req)));
            }
            return send(res, 200, { role, password: pw });
        }
        if (p === '/api/admin/sign-out-all' && req.method === 'POST') {
            AUTH.revokeAll();
            note('access.sign-out-all', { summary: 'signed out every crew and patch session' });
            return send(res, 200, { ok: true });
        }
        return send(res, 404, { error: 'not found' });
    }

    // Phones mark patches (patched, input signal, output destination) and
    // nothing else. With login on, a patch session can do this on its show only.
    const pm = p.match(/^\/api\/projects\/([^/]+)\/patch\/([^/]+)$/);
    if (pm && req.method === 'POST') {
        const [, id, chId] = pm;
        if (!ID_RE.test(id)) return send(res, 400, { error: 'bad id' });
        const file = fileOf(id);
        const proj = readJSON(file, null);
        if (!proj) return send(res, 404, { error: 'no such project' });
        const ch = (proj.channels || []).find(c => c.id === chId);
        if (!ch) return send(res, 404, { error: 'no such patch' });
        const patchBody = await readBody(req) || {};
        // the name comes from the login, never from the phone
        delete patchBody.by;
        if (AUTH.enabled && sess && sess.name) patchBody.by = sess.name;
        applyPatch(ch, patchBody);
        const saved = { ...proj, rev: (proj.rev || 0) + 1, updated: new Date().toISOString() };
        writeJSON(file, saved);
        note('patch.mark', { show: id, showName: proj.name, summary: `${ch.name || chId}: ${JSON.stringify(patchBody).slice(0, 300)}` });
        broadcast({ type: 'project', id, rev: saved.rev, clientId: req.headers['x-client-id'] || null });
        return send(res, 200, { id, rev: saved.rev, channel: ch });
    }

    if (p.startsWith('/api/') && writing && !canEdit(sess)) {
        return send(res, 403, { error: AUTH.enabled ? 'Your login can mark patches but not edit.' : 'This view is read-only. Edit on the computer running Open EIC.' });
    }

    if (p === '/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify({ type: 'hello', activeId: sess && sess.role === 'patch' ? sess.show : activeId() })}\n\n`);
        res.sess = sess;
        clients.add(res);
        presence();
        req.on('close', () => { clients.delete(res); presence(); });
        return;
    }
    if (p === '/api/info' && req.method === 'GET') {
        return send(res, 200, { app: 'Open EIC', version: VERSION, port: PORT, urls: PUBLIC_URL ? [{ iface: 'web', url: PUBLIC_URL }] : lanUrls(), activeId: sess && sess.role === 'patch' ? sess.show : activeId(), canEdit: canEdit(sess), role: sess ? sess.role : null });
    }
    // What people do in the browser - undo, redo, errors - for the activity log,
    // logged against whoever is signed in (crew or admin). Short entries only.
    // Event chat: one running conversation per show, for whoever is signed in to
    // edit it. Kept beside the show (data/chat/<show>.jsonl), newest 300 sent.
    const ci = p.match(/^\/api\/projects\/([^/]+)\/chat\/img\/([a-f0-9]{12})$/);
    if (ci && ID_RE.test(ci[1]) && req.method === 'GET') {
        let buf; try { buf = fs.readFileSync(CHAT.imgFile(ci[1], ci[2])); } catch { return send(res, 404, { error: 'no such picture' }); }
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
        return res.end(buf);
    }
    const cm = p.match(/^\/api\/projects\/([^/]+)\/chat(?:\/([a-z0-9-]+)(?:\/(react|pin))?)?$/);
    if (cm && ID_RE.test(cm[1])) {
        const [, show, mid, act] = cm;
        if (!fs.existsSync(fileOf(show))) return send(res, 404, { error: 'no such show' });
        const by = { name: sess ? sess.name : 'local', role: sess ? sess.role : null };
        const done = (r, op) => {
            if (r.error) return send(res, r.status || 400, { error: r.error });
            broadcast({ type: 'chat', op, id: show, msg: r.msg });
            return send(res, 200, r.msg);
        };
        if (!mid && req.method === 'GET') return send(res, 200, CHAT.list(show));
        if (!mid && req.method === 'POST') {
            const body = await readBody(req, 6 * 1024 * 1024);
            const online = [...clients].map(c => c.sess && c.sess.name).filter(Boolean);
            return done(CHAT.post(show, by, body.text, online, body.image || null), 'new');
        }
        if (mid && act === 'react' && req.method === 'POST') return done(CHAT.react(show, by, mid, String((await readBody(req, 1024)).emoji || '')), 'update');
        if (mid && act === 'pin' && req.method === 'POST') return done(CHAT.pin(show, by, mid, !!(await readBody(req, 1024)).on), 'update');
        if (mid && !act && req.method === 'DELETE') return done(CHAT.remove(show, by, mid), 'update');
    }
    if (p === '/api/client-log' && req.method === 'POST') {
        const body = await readBody(req, 8192);
        const type = String(body.type || '').replace(/[^a-z0-9.\-]/gi, '').slice(0, 40);
        if (!type) return send(res, 400, { error: 'type required' });
        note(`ui.${type}`, { show: body.show ? String(body.show).slice(0, 80) : null, summary: String(body.summary || '').slice(0, 400),
            ...(body.stack ? { stack: String(body.stack).slice(0, 600) } : {}), version: String(body.version || '').slice(0, 20) });
        return send(res, 200, { ok: true });
    }
    // With login on, only the admin picks which show is open, and makes or deletes
    // shows: the crew work in whichever show the admin has open.
    const adminOnly = AUTH.enabled && sess && sess.role !== 'admin';
    if (adminOnly && ((p === '/api/active' && req.method === 'POST') || (p === '/api/projects' && req.method === 'POST')
        || (/^\/api\/projects\/[^/]+$/.test(p) && req.method === 'DELETE'))) {
        return send(res, 403, { error: 'Only the admin can change which show is open, or add and delete shows.' });
    }
    if (p === '/api/projects' && req.method === 'GET') return send(res, 200, listProjects());
    if (p === '/api/projects' && req.method === 'POST') {
        const body = await readBody(req);
        const proj = body && body.project && typeof body.project === 'object' ? body.project : { name: body.name };
        const id = newId(proj.name);
        const now = new Date().toISOString();
        const saved = { ...proj, id, rev: 1, created: now, updated: now };
        writeJSON(fileOf(id), saved);
        setActive(id);
        note('project.create', { show: id, showName: saved.name, summary: 'new show' });
        broadcast({ type: 'projects' });
        broadcast({ type: 'active', activeId: id });
        return send(res, 201, saved);
    }
    if (p === '/api/active' && req.method === 'GET') {
        const id = sess && sess.role === 'patch' ? sess.show : activeId();
        const ent = id ? projectText(id) : null;
        if (!ent) return send(res, 200, null);
        if (res.gzipOk && ent.text.length >= GZIP_MIN && !ent.gz) ent.gz = zlib.gzipSync(ent.text, { level: 6 });
        return sendText(res, 200, ent.text, 'application/json', ent.gz);
    }
    if (p === '/api/active' && req.method === 'POST') {
        const { id } = await readBody(req);
        if (!ID_RE.test(id || '') || !fs.existsSync(fileOf(id))) return send(res, 404, { error: 'no such project' });
        setActive(id);
        note('project.open', { show: id, summary: 'made the open show' });
        broadcast({ type: 'active', activeId: id });
        return send(res, 200, { activeId: id });
    }
    if (m) {
        const id = m[1];
        if (!ID_RE.test(id)) return send(res, 400, { error: 'bad id' });
        const file = fileOf(id);
        if (req.method === 'GET') {
            const ent = projectText(id);
            if (!ent) return send(res, 404, { error: 'no such project' });
            if (res.gzipOk && ent.text.length >= GZIP_MIN && !ent.gz) ent.gz = zlib.gzipSync(ent.text, { level: 6 });
            return sendText(res, 200, ent.text, 'application/json', ent.gz);
        }
        if (req.method === 'PUT') {
            if (!fs.existsSync(file)) return send(res, 404, { error: 'no such project' });
            const body = await readBody(req);
            const prev = readJSON(file, {});
            const saved = { ...body, id, rev: (prev.rev || 0) + 1, created: prev.created, updated: new Date().toISOString() };
            writeJSON(file, saved);
            const change = summarizeChange(prev, saved);
            if (change) note('project.update', { show: id, showName: saved.name, summary: change, rev: saved.rev });
            broadcast({ type: 'project', id, rev: saved.rev, clientId: req.headers['x-client-id'] || null });
            if (prev.name !== saved.name) broadcast({ type: 'projects' });
            return send(res, 200, { id, rev: saved.rev, updated: saved.updated });
        }
        if (req.method === 'DELETE') {
            if (!fs.existsSync(file)) return send(res, 404, { error: 'no such project' });
            fs.renameSync(file, path.join(TRASH, `${id}-${Date.now()}.json`));
            note('project.delete', { show: id, summary: 'moved to trash' });
            if (getState().activeId === id) setActive(activeId());
            broadcast({ type: 'projects' });
            broadcast({ type: 'active', activeId: activeId() });
            return send(res, 200, { deleted: id });
        }
    }
    if (p.startsWith('/api/')) return send(res, 404, { error: 'not found' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method' });
    return serveStatic(req, res, p);
}

const server = http.createServer((req, res) => {
    handle(req, res).catch(err => {
        LOG.log({ type: 'error', actor: null, ip: clientIp(req), summary: `${req.method} ${String(req.url).split('?')[0]}: ${String(err && err.message || err)}`, stack: err && err.stack ? String(err.stack).split('\n').slice(0, 4).join(' | ') : undefined });
        if (!res.headersSent) send(res, 400, { error: String(err && err.message || err) });
    });
});

server.listen(PORT, HOST, () => {
    console.log(`Open EIC ${VERSION}`);
    let shows = 0; try { shows = fs.readdirSync(PROJ).filter(f => f.endsWith('.json')).length; } catch { /* none yet */ }
    console.log(`  Data folder: ${DATA} (${shows} shows)` + (AUTH.enabled ? `; login on, saved: ${JSON.stringify(AUTH.report())}` : '; login off'));
    console.log(`  Editor (this Mac):  http://localhost:${PORT}`);
    for (const u of lanUrls()) console.log(`  Phone view (${u.iface}): ${u.url}/view`);
});
