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
import { fileURLToPath } from 'node:url';
import { builtinLibrary } from './public/devices.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(ROOT, 'public');
const DATA = process.env.OFP_DATA || path.join(ROOT, 'data');
const PROJ = path.join(DATA, 'projects');
const TRASH = path.join(DATA, 'trash');
const STATE = path.join(DATA, 'state.json');
const LIBRARY = path.join(DATA, 'library.json');
const PORT = parseInt(process.env.PORT, 10) || 8640;
const HOST = process.env.HOST || '0.0.0.0';
const REMOTE_EDIT = process.env.OFP_ALLOW_REMOTE_EDIT === '1';
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

fs.mkdirSync(PROJ, { recursive: true });
fs.mkdirSync(TRASH, { recursive: true });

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

function listProjects() {
    return fs.readdirSync(PROJ).filter(f => f.endsWith('.json')).map(f => {
        const id = f.slice(0, -5);
        const p = readJSON(fileOf(id), null);
        return p && { id, name: p.name || id, updated: p.updated || null };
    }).filter(Boolean).sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
}

// The device library is shared by every show. It starts with the built-in
// devices (the CV Shed, AJA FiDO, generic SDI ST/LC...) and keeps whatever
// is added or changed. Built-ins added in a later version join an existing
// library, unless the user removed them.
function getLibrary() {
    const lib = readJSON(LIBRARY, null) || { devices: [], removed: [] };
    if (!Array.isArray(lib.devices)) lib.devices = [];
    const removed = new Set(lib.removed || []);
    const builtins = builtinLibrary();
    const latest = new Map(builtins.map(d => [d.id, d]));
    // A built-in the user never edited follows the newest version of it.
    let changed = false;
    lib.devices = lib.devices.flatMap(d => {
        if (!d.builtin || d.edited) return [d];
        const now = latest.get(d.id);
        if (!now) { changed = true; return []; }
        if ((d.rev || 1) < (now.rev || 1)) { changed = true; return [now]; }
        return [d];
    });
    const have = new Set(lib.devices.map(d => d.id));
    const add = builtins.filter(d => !have.has(d.id) && !removed.has(d.id));
    if (add.length || changed || !fs.existsSync(LIBRARY)) {
        lib.devices.push(...add);
        lib.removed = [...removed];
        lib.updated = new Date().toISOString();
        writeJSON(LIBRARY, lib);
    }
    return lib;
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
function broadcast(event) {
    const line = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of clients) res.write(line);
}
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 20000).unref();

// ---- helpers --------------------------------------------------------------
function send(res, code, body, type = 'application/json') {
    const data = type === 'application/json' ? JSON.stringify(body) : body;
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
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

function serveStatic(req, res, pathname) {
    const routes = { '/': 'index.html', '/view': 'view.html', '/view/': 'view.html', '/patch': 'patch.html', '/patch/': 'patch.html', '/view/patch': 'patch.html' };
    const rel = routes[pathname] || pathname.replace(/^\/+/, '');
    const file = path.normalize(path.join(PUB, rel));
    if (!file.startsWith(PUB + path.sep)) return send(res, 403, { error: 'forbidden' });
    fs.readFile(file, (err, buf) => {
        if (err) return send(res, 404, { error: 'not found' });
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
        res.end(buf);
    });
}

// ---- routes ---------------------------------------------------------------
async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const m = p.match(/^\/api\/projects\/([^/]+)$/);
    const writing = req.method !== 'GET' && req.method !== 'HEAD';

    // Phones on the show network may mark patches (patched, input signal,
    // output destination) and nothing else.
    const pm = p.match(/^\/api\/projects\/([^/]+)\/patch\/([^/]+)$/);
    if (pm && req.method === 'POST') {
        const [, id, chId] = pm;
        if (!ID_RE.test(id)) return send(res, 400, { error: 'bad id' });
        const file = fileOf(id);
        const proj = readJSON(file, null);
        if (!proj) return send(res, 404, { error: 'no such project' });
        const ch = (proj.channels || []).find(c => c.id === chId);
        if (!ch) return send(res, 404, { error: 'no such patch' });
        const body = await readBody(req) || {};
        if ('patched' in body) { if (body.patched) ch.patched = true; else delete ch.patched; }
        for (const k of ['patchIn', 'patchOut']) {
            if (!(k in body)) continue;
            const v = String(body[k] ?? '').slice(0, 200);
            if (v.trim()) ch[k] = v; else delete ch[k];
        }
        const saved = { ...proj, rev: (proj.rev || 0) + 1, updated: new Date().toISOString() };
        writeJSON(file, saved);
        broadcast({ type: 'project', id, rev: saved.rev, clientId: req.headers['x-client-id'] || null });
        return send(res, 200, { id, rev: saved.rev, channel: ch });
    }

    if (p.startsWith('/api/') && writing && !REMOTE_EDIT && !isLocal(req)) {
        return send(res, 403, { error: 'This view is read-only. Edit on the computer running Open EIC.' });
    }

    if (p === '/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify({ type: 'hello', activeId: activeId() })}\n\n`);
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
    }
    if (p === '/api/info' && req.method === 'GET') {
        return send(res, 200, { app: 'Open EIC', version: VERSION, port: PORT, urls: lanUrls(), activeId: activeId(), canEdit: REMOTE_EDIT || isLocal(req) });
    }
    if (p === '/api/library' && req.method === 'GET') return send(res, 200, getLibrary());
    if (p === '/api/library' && req.method === 'PUT') {
        const body = await readBody(req);
        if (!body || !Array.isArray(body.devices)) return send(res, 400, { error: 'devices missing' });
        const saved = { devices: body.devices, removed: Array.isArray(body.removed) ? body.removed : (getLibrary().removed || []), updated: new Date().toISOString() };
        writeJSON(LIBRARY, saved);
        broadcast({ type: 'library', clientId: req.headers['x-client-id'] || null });
        return send(res, 200, { updated: saved.updated });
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
        broadcast({ type: 'projects' });
        broadcast({ type: 'active', activeId: id });
        return send(res, 201, saved);
    }
    if (p === '/api/active' && req.method === 'GET') {
        const id = activeId();
        return send(res, 200, id ? readJSON(fileOf(id), null) : null);
    }
    if (p === '/api/active' && req.method === 'POST') {
        const { id } = await readBody(req);
        if (!ID_RE.test(id || '') || !fs.existsSync(fileOf(id))) return send(res, 404, { error: 'no such project' });
        setActive(id);
        broadcast({ type: 'active', activeId: id });
        return send(res, 200, { activeId: id });
    }
    if (m) {
        const id = m[1];
        if (!ID_RE.test(id)) return send(res, 400, { error: 'bad id' });
        const file = fileOf(id);
        if (req.method === 'GET') {
            const proj = readJSON(file, null);
            return proj ? send(res, 200, proj) : send(res, 404, { error: 'no such project' });
        }
        if (req.method === 'PUT') {
            if (!fs.existsSync(file)) return send(res, 404, { error: 'no such project' });
            const body = await readBody(req);
            const prev = readJSON(file, {});
            const saved = { ...body, id, rev: (prev.rev || 0) + 1, created: prev.created, updated: new Date().toISOString() };
            writeJSON(file, saved);
            broadcast({ type: 'project', id, rev: saved.rev, clientId: req.headers['x-client-id'] || null });
            if (prev.name !== saved.name) broadcast({ type: 'projects' });
            return send(res, 200, { id, rev: saved.rev, updated: saved.updated });
        }
        if (req.method === 'DELETE') {
            if (!fs.existsSync(file)) return send(res, 404, { error: 'no such project' });
            fs.renameSync(file, path.join(TRASH, `${id}-${Date.now()}.json`));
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
    handle(req, res).catch(err => send(res, 400, { error: String(err && err.message || err) }));
});

server.listen(PORT, HOST, () => {
    console.log(`Open EIC ${VERSION}`);
    console.log(`  Editor (this Mac):  http://localhost:${PORT}`);
    for (const u of lanUrls()) console.log(`  Phone view (${u.iface}): ${u.url}/view`);
});
