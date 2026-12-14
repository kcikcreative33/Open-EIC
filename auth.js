// Open EIC - optional password login. No dependencies.
//
// Off by default: with no OFP_ADMIN_PASSWORD set (the Mac app, `npm start`
// on a show network) nothing here is active and the app works exactly as it
// always has. Set OFP_ADMIN_PASSWORD (and optionally OFP_CREW_PASSWORD) and
// every page and API call needs a login.
//
// Roles
//   admin  everything, plus the activity log and access page
//   crew   edit shows; no log, no access page
//   patch  one show only, phone patch mode only (a password per show)
//
// Sessions are signed cookies. The signing key for each role includes that
// role's password, so changing a password signs everyone in that role out.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

const DAY = 24 * 60 * 60 * 1000;
export const COOKIE = 'ofp_session';
const TTL = { admin: 30 * DAY, crew: 30 * DAY, patch: 7 * DAY };

function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
    return `${salt}:${crypto.scryptSync(String(pw), salt, 32).toString('hex')}`;
}
function checkPassword(pw, stored) {
    const [salt, hex] = String(stored || '').split(':');
    if (!salt || !hex) return false;
    const got = crypto.scryptSync(String(pw), salt, 32);
    const want = Buffer.from(hex, 'hex');
    return got.length === want.length && crypto.timingSafeEqual(got, want);
}

export function parseCookies(header) {
    const out = {};
    for (const part of String(header || '').split(';')) {
        const i = part.indexOf('=');
        if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    }
    return out;
}

export function createAuth({ dataDir, env = process.env, now = () => Date.now() }) {
    const adminPw = env.OFP_ADMIN_PASSWORD || '';
    const crewPw = env.OFP_CREW_PASSWORD || '';
    const secret = env.OFP_SESSION_SECRET || '';
    const enabled = !!adminPw;
    const file = path.join(dataDir, 'access.json');

    function load() {
        try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
    }
    function save(data) {
        fs.mkdirSync(dataDir, { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
        fs.renameSync(tmp, file);
    }

    // The key a role's cookies are signed with. Change the password (or the
    // show's patch password) and every cookie signed with the old one dies.
    function keyFor(role, show) {
        let material;
        if (role === 'admin') material = adminPw;
        else if (role === 'crew') material = crewPw;
        else if (role === 'patch') material = ((load().patch || {})[show] || {}).hash || '';
        else return null;
        if (!material) return null;
        return sha(`${secret}|${role}|${show || ''}|${material}`);
    }
    const sign = (key, body) => crypto.createHmac('sha256', key).update(body).digest('base64url');

    function issue({ role, name, show }) {
        const key = keyFor(role, show);
        if (!key) return null;
        const iat = now();
        const exp = iat + TTL[role];
        const body = Buffer.from(JSON.stringify({ r: role, n: name, s: show || null, i: iat, e: exp })).toString('base64url');
        return { value: `${body}.${sign(key, body)}`, maxAge: Math.floor(TTL[role] / 1000) };
    }

    // The session a request carries, or null.
    function session(req) {
        const raw = parseCookies(req.headers.cookie)[COOKIE];
        if (!raw) return null;
        const [body, sig] = raw.split('.');
        if (!body || !sig) return null;
        let claims;
        try { claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
        if (!claims || !['admin', 'crew', 'patch'].includes(claims.r)) return null;
        const key = keyFor(claims.r, claims.s);
        if (!key) return null;
        const want = sign(key, body);
        if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
        if (!(claims.e > now())) return null;
        if (claims.r !== 'admin' && !(claims.i >= (load().revokedBefore || 0))) return null;
        return { role: claims.r, name: String(claims.n || '').slice(0, 40) || claims.r, show: claims.s || null };
    }

    // ---- login, with a brake on guessing --------------------------------
    const fails = new Map();
    const LIMIT = 10, WINDOW = 15 * 60 * 1000;
    function throttled(ip) {
        const f = fails.get(ip);
        if (!f) return false;
        if (f.reset < now()) { fails.delete(ip); return false; }
        return f.count >= LIMIT;
    }
    function noteFail(ip) {
        const f = fails.get(ip);
        if (!f || f.reset < now()) fails.set(ip, { count: 1, reset: now() + WINDOW });
        else f.count++;
    }

    // -> { ok:true, role, name, show, cookie } | { ok:false, status, error }
    function login({ name, password, show, ip }) {
        if (!enabled) return { ok: false, status: 400, error: 'Login is not turned on.' };
        const who = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
        if (!who) return { ok: false, status: 400, error: 'Enter your name.' };
        if (throttled(ip)) return { ok: false, status: 429, error: 'Too many tries. Wait a few minutes.' };
        const pw = String(password || '');
        let role = null;
        if (show) {
            const rec = (load().patch || {})[show];
            if (rec && checkPassword(pw, rec.hash)) role = 'patch';
        } else if (same(pw, adminPw)) role = 'admin';
        else if (crewPw && same(pw, crewPw)) role = 'crew';
        if (!role) { noteFail(ip); return { ok: false, status: 401, error: 'Wrong password.' }; }
        fails.delete(ip);
        const cookie = issue({ role, name: who, show: role === 'patch' ? show : null });
        return { ok: true, role, name: who, show: role === 'patch' ? show : null, cookie };
    }

    // ---- per-show patch passwords --------------------------------------
    function setPatchPassword(show, password) {
        const data = load();
        data.patch = data.patch || {};
        data.patch[show] = { hash: hashPassword(password), updated: new Date(now()).toISOString() };
        save(data);
    }
    function clearPatchPassword(show) {
        const data = load();
        if (data.patch && data.patch[show]) { delete data.patch[show]; save(data); return true; }
        return false;
    }
    function patchInfo(show) {
        const rec = (load().patch || {})[show];
        return rec ? { enabled: true, updated: rec.updated } : { enabled: false };
    }
    // Sign out every crew and patch session at once. Admin sessions stay.
    function revokeAll() {
        const data = load();
        data.revokedBefore = now() + 1;
        save(data);
    }

    return { enabled, hasCrew: !!crewPw, session, issue, login, setPatchPassword, clearPatchPassword, patchInfo, revokeAll };
}

export function cookieHeader(cookie, secure) {
    return `${COOKIE}=${encodeURIComponent(cookie.value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${cookie.maxAge}${secure ? '; Secure' : ''}`;
}
export function clearCookieHeader(secure) {
    return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}
export function generatePassword() {
    // Easy to read out over a radio: no 0/O/1/l.
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    let out = '';
    for (const b of crypto.randomBytes(10)) out += alphabet[b % alphabet.length];
    return `${out.slice(0, 5)}-${out.slice(5)}`;
}
