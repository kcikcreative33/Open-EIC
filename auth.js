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
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

const DAY = 24 * 60 * 60 * 1000;
export const COOKIE = 'ofp_session';
const TTL = { admin: 30 * DAY, crew: 30 * DAY, patch: 7 * DAY };

// Passwords set from the admin page are stored as a salted scrypt hash. It runs
// off the main thread, so a login never holds up the rest of the server.
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const MIN_PASSWORD = 8;
async function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
    return `s2:${salt}:${(await scrypt(String(pw), salt, 32, SCRYPT)).toString('hex')}`;
}
async function checkPassword(pw, stored) {
    const parts = String(stored || '').split(':');
    const v2 = parts[0] === 's2';
    const [salt, hex] = v2 ? parts.slice(1) : parts;
    if (!salt || !hex) return false;
    const got = await scrypt(String(pw), salt, 32, v2 ? SCRYPT : undefined);
    const want = Buffer.from(hex, 'hex');
    return got.length === want.length && crypto.timingSafeEqual(got, want);
}
let dummy = null; // so an unknown show takes as long to refuse as a wrong password
const dummyHash = () => dummy || (dummy = hashPassword('not-a-real-password'));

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
    // A hosted site must have its own session secret; the Mac app needs none.
    if (enabled && env.NODE_ENV === 'production' && !secret) throw new Error('Set OFP_SESSION_SECRET (a long random string) to run with login in production.');
    const file = path.join(dataDir, 'access.json');

    // Every request is checked against this file (the key a cookie is signed with, who was signed
    // out), so it is read once and kept until the file changes on disk. What load() returns is
    // shared: read it, never change it (use edit() to change something and save it).
    let seen = null;   // { stamp, data }
    function load() {
        let st; try { st = fs.statSync(file); } catch { seen = null; return {}; }
        const stamp = `${st.ino}:${st.mtimeMs}:${st.size}`;
        if (seen && seen.stamp === stamp) return seen.data;
        let data = {}; try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* a missing or torn file reads as empty */ }
        seen = { stamp, data };
        return data;
    }
    const edit = () => structuredClone(load());
    function save(data) {
        fs.mkdirSync(dataDir, { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
        fs.renameSync(tmp, file);
        seen = null;
    }

    // The key a role's cookies are signed with. Change the password (or the
    // show's patch password) and every cookie signed with the old one dies.
    function keyFor(role, show) {
        let material;
        const own = load().passwords || {};
        if (role === 'admin') material = (own.admin && own.admin.hash) || adminPw;
        else if (role === 'crew') material = (own.crew && own.crew.hash) || crewPw;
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
    // Three limits per 15 minutes, like the LED calculator's: 5 wrong tries from
    // one address at one login (admin/crew, or one show), 20 from one address
    // anywhere, and 60 at one login from anywhere. In memory, so a restart clears it.
    const fails = new Map();
    const WINDOW = 15 * 60 * 1000;
    const limits = (ip, target) => [[`ipt:${ip}|${target}`, 5], [`ip:${ip}`, 20], [`t:${target}`, 60]];
    function throttled(ip, target) {
        return limits(ip, target).some(([k, max]) => {
            const f = fails.get(k);
            if (!f) return false;
            if (f.reset < now()) { fails.delete(k); return false; }
            return f.count >= max;
        });
    }
    function noteFail(ip, target) {
        for (const [k] of limits(ip, target)) {
            const f = fails.get(k);
            if (!f || f.reset < now()) fails.set(k, { count: 1, reset: now() + WINDOW });
            else f.count++;
        }
    }

    // -> { ok:true, role, name, show, cookie } | { ok:false, status, error }
    async function login({ name, password, show, ip }) {
        if (!enabled) return { ok: false, status: 400, error: 'Login is not turned on.' };
        const who = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
        if (!who) return { ok: false, status: 400, error: 'Enter your name.' };
        const target = show || 'site';
        if (throttled(ip, target)) return { ok: false, status: 429, error: 'Too many tries. Wait a few minutes.' };
        const pw = String(password || '');
        let role = null;
        if (show) {
            const rec = (load().patch || {})[show];
            if (await checkPassword(pw, rec ? rec.hash : await dummyHash()) && rec) role = 'patch';
        } else {
            const own = load().passwords || {};
            const ok = async (r, env) => own[r] && own[r].hash ? checkPassword(pw, own[r].hash) : (!!env && same(pw, env));
            if (await ok('admin', adminPw)) role = 'admin';
            else if (await ok('crew', crewPw)) role = 'crew';
        }
        if (!role) { noteFail(ip, target); return { ok: false, status: 401, error: 'Wrong password.' }; }
        fails.delete(`ipt:${ip}|${target}`);
        const cookie = issue({ role, name: who, show: role === 'patch' ? show : null });
        return { ok: true, role, name: who, show: role === 'patch' ? show : null, cookie };
    }

    // ---- per-show patch passwords --------------------------------------
    async function setPatchPassword(show, password) {
        const hash = await hashPassword(password);
        const data = edit();
        data.patch = data.patch || {};
        data.patch[show] = { hash, updated: new Date(now()).toISOString() };
        save(data);
    }
    function clearPatchPassword(show) {
        const data = edit();
        if (data.patch && data.patch[show]) { delete data.patch[show]; save(data); return true; }
        return false;
    }
    function patchInfo(show) {
        const rec = (load().patch || {})[show];
        return rec ? { enabled: true, updated: rec.updated } : { enabled: false };
    }
    // ---- the admin and crew passwords, changeable from the admin page -------
    // A password set here wins over the OFP_*_PASSWORD variable; clearing it
    // goes back to the variable. Changing one signs that role out everywhere.
    async function setRolePassword(role, password) {
        if (!['admin', 'crew'].includes(role)) throw new Error('bad role');
        const hash = await hashPassword(password);
        const data = edit();
        data.passwords = data.passwords || {};
        data.passwords[role] = { hash, updated: new Date(now()).toISOString() };
        save(data);
    }
    function clearRolePassword(role) {
        const data = edit();
        if (data.passwords && data.passwords[role]) { delete data.passwords[role]; save(data); return true; }
        return false;
    }
    function roleInfo() {
        const own = load().passwords || {};
        const one = (r, env) => ({ set: !!(own[r] || env), source: own[r] ? 'admin page' : (env ? 'server setting' : null), updated: own[r] ? own[r].updated : null });
        return { admin: one('admin', adminPw), crew: one('crew', crewPw) };
    }
    // Sign out every crew and patch session at once. Admin sessions stay.
    function revokeAll() {
        const data = edit();
        data.revokedBefore = now() + 1;
        save(data);
    }

    // For the startup log: what is saved in the data folder (never the secrets).
    function report() {
        const d = load();
        return { file: fs.existsSync(file), adminOverride: !!(d.passwords || {}).admin, crewOverride: !!(d.passwords || {}).crew,
            patchShows: Object.keys(d.patch || {}).length, revokedBefore: d.revokedBefore || null };
    }
    return { report, enabled, hasCrew: () => !!(crewPw || ((load().passwords || {}).crew)), setRolePassword, clearRolePassword, roleInfo, session, issue, login, setPatchPassword, clearPatchPassword, patchInfo, revokeAll };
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
