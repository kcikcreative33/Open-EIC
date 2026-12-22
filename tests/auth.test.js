import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createAuth, parseCookies, COOKIE } from '../auth.js';
import { createActivity, summarizeChange } from '../activity.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ofp-test-'));
const reqWith = cookie => ({ headers: { cookie: `${COOKIE}=${encodeURIComponent(cookie.value)}` } });

test('login is off unless an admin password is set', async () => {
    const a = createAuth({ dataDir: tmp(), env: {} });
    assert.equal(a.enabled, false);
    assert.equal((await a.login({ name: 'x', password: 'y', ip: '1' })).ok, false);
});

test('admin, crew and wrong passwords', async () => {
    const a = createAuth({ dataDir: tmp(), env: { OFP_ADMIN_PASSWORD: 'adm', OFP_CREW_PASSWORD: 'crew' } });
    const adm = await a.login({ name: 'Jared', password: 'adm', ip: '1' });
    assert.equal(adm.role, 'admin');
    const crew = await a.login({ name: 'Sam', password: 'crew', ip: '1' });
    assert.equal(crew.role, 'crew');
    assert.deepEqual(a.session(reqWith(crew.cookie)), { role: 'crew', name: 'Sam', show: null });
    assert.equal((await a.login({ name: 'x', password: 'nope', ip: '1' })).status, 401);
    assert.equal((await a.login({ name: '', password: 'adm', ip: '1' })).status, 400);
});

test('a tampered cookie is refused', async () => {
    const a = createAuth({ dataDir: tmp(), env: { OFP_ADMIN_PASSWORD: 'adm', OFP_CREW_PASSWORD: 'crew' } });
    const crew = await a.login({ name: 'Sam', password: 'crew', ip: '1' });
    const [body, sig] = crew.cookie.value.split('.');
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString());
    claims.r = 'admin';
    const forged = { value: `${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${sig}` };
    assert.equal(a.session(reqWith(forged)), null);
});

test('changing a password signs that role out', async () => {
    const dir = tmp();
    const a = createAuth({ dataDir: dir, env: { OFP_ADMIN_PASSWORD: 'adm', OFP_CREW_PASSWORD: 'crew' } });
    const crew = await a.login({ name: 'Sam', password: 'crew', ip: '1' });
    const b = createAuth({ dataDir: dir, env: { OFP_ADMIN_PASSWORD: 'adm', OFP_CREW_PASSWORD: 'crew2' } });
    assert.equal(b.session(reqWith(crew.cookie)), null);
});

test('patch passwords are per show and revocable', async () => {
    const a = createAuth({ dataDir: tmp(), env: { OFP_ADMIN_PASSWORD: 'adm' } });
    assert.equal((await a.login({ name: 'P', password: 'x', show: 'show-a', ip: '1' })).ok, false);
    await a.setPatchPassword('show-a', 'secret-1');
    const ok = await a.login({ name: 'Pat', password: 'secret-1', show: 'show-a', ip: '1' });
    assert.equal(ok.role, 'patch');
    assert.equal(a.session(reqWith(ok.cookie)).show, 'show-a');
    assert.equal((await a.login({ name: 'Pat', password: 'secret-1', show: 'show-b', ip: '1' })).ok, false);
    // a new password kills the old session
    await a.setPatchPassword('show-a', 'secret-2');
    assert.equal(a.session(reqWith(ok.cookie)), null);
    const again = await a.login({ name: 'Pat', password: 'secret-2', show: 'show-a', ip: '1' });
    assert.equal(a.session(reqWith(again.cookie)).role, 'patch');
    a.clearPatchPassword('show-a');
    assert.equal(a.session(reqWith(again.cookie)), null);
});

test('sign out everyone leaves admin alone', async () => {
    let t = 1000;
    const a = createAuth({ dataDir: tmp(), env: { OFP_ADMIN_PASSWORD: 'adm', OFP_CREW_PASSWORD: 'crew' }, now: () => t });
    const adm = await a.login({ name: 'J', password: 'adm', ip: '1' });
    const crew = await a.login({ name: 'S', password: 'crew', ip: '1' });
    t = 2000; a.revokeAll(); t = 3000;
    assert.equal(a.session(reqWith(crew.cookie)), null);
    assert.equal(a.session(reqWith(adm.cookie)).role, 'admin');
});

test('admin and crew passwords can be changed and reset', async () => {
    const dir = tmp();
    const a = createAuth({ dataDir: dir, env: { OFP_ADMIN_PASSWORD: 'adm', OFP_CREW_PASSWORD: 'crew' } });
    const crew = await a.login({ name: 'S', password: 'crew', ip: '1' });
    await a.setRolePassword('crew', 'newcrew');
    assert.equal(a.session(reqWith(crew.cookie)), null);
    assert.equal((await a.login({ name: 'S', password: 'crew', ip: '1' })).ok, false);
    assert.equal((await a.login({ name: 'S', password: 'newcrew', ip: '1' })).role, 'crew');
    await a.setRolePassword('admin', 'newadmin');
    assert.equal((await a.login({ name: 'J', password: 'adm', ip: '1' })).ok, false);
    assert.equal((await a.login({ name: 'J', password: 'newadmin', ip: '1' })).role, 'admin');
    // a restart (new instance, same data folder) keeps them; resetting returns to the variable
    const b = createAuth({ dataDir: dir, env: { OFP_ADMIN_PASSWORD: 'adm', OFP_CREW_PASSWORD: 'crew' } });
    assert.equal((await b.login({ name: 'J', password: 'newadmin', ip: '2' })).role, 'admin');
    b.clearRolePassword('admin');
    assert.equal((await b.login({ name: 'J', password: 'adm', ip: '2' })).role, 'admin');
});

test('too many wrong passwords are throttled', async () => {
    const a = createAuth({ dataDir: tmp(), env: { OFP_ADMIN_PASSWORD: 'adm' } });
    for (let i = 0; i < 5; i++) await a.login({ name: 'x', password: 'bad', ip: '9' });
    assert.equal((await a.login({ name: 'x', password: 'adm', ip: '9' })).status, 429);
    assert.equal((await a.login({ name: 'x', password: 'adm', ip: '8' })).ok, true);
});

test('sessions expire', async () => {
    let t = 0;
    const a = createAuth({ dataDir: tmp(), env: { OFP_ADMIN_PASSWORD: 'adm' }, now: () => t });
    const adm = await a.login({ name: 'J', password: 'adm', ip: '1' });
    t = 31 * 24 * 3600 * 1000;
    assert.equal(a.session(reqWith(adm.cookie)), null);
});

test('activity log writes, filters and summarizes', async () => {
    const log = createActivity(tmp());
    log.log({ type: 'project.update', actor: 'Sam', show: 'a', summary: 'cables +1' });
    log.log({ type: 'auth.login', actor: 'Jared' });
    assert.equal(log.read({}).length, 2);
    assert.equal(log.read({ actor: 'Sam' }).length, 1);
    assert.equal(log.read({ type: 'auth' })[0].actor, 'Jared');
    assert.equal(log.read({ q: 'cables' }).length, 1);
    const prev = { name: 'A', cables: [{ id: '1', n: 1 }, { id: '2' }], locations: [] };
    const next = { name: 'B', cables: [{ id: '1', n: 2 }, { id: '3' }], locations: [] };
    assert.equal(summarizeChange(prev, next), 'renamed "A" to "B", cables +1 ~1 -1');
    assert.equal(summarizeChange(prev, prev), '');
});

// ---- the whole server, with login on ----------------------------------------
test('server: login gates everything, roles are enforced, patch is one show', async t => {
    const dir = tmp();
    const port = 20000 + Math.floor(Math.random() * 20000);
    const child = spawn(process.execPath, ['server.js'], {
        cwd: path.resolve(import.meta.dirname, '..'),
        env: { ...process.env, PORT: String(port), OFP_DATA: dir, OFP_ADMIN_PASSWORD: 'adm', OFP_CREW_PASSWORD: 'crew', HOST: '127.0.0.1' },
        stdio: 'ignore',
    });
    t.after(() => child.kill());
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 50; i++) { try { await fetch(`${base}/healthz`); break; } catch { await new Promise(r => setTimeout(r, 100)); } }

    const call = async (method, url, { cookie, body, headers } = {}) => {
        const r = await fetch(base + url, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body && JSON.stringify(body) });
        const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
        return { status: r.status, json, text, headers: r.headers };
    };
    const login = async (name, password, show) => {
        const r = await call('POST', '/api/auth/login', { body: { name, password, show } });
        return { r, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
    };

    assert.equal((await call('GET', '/api/projects')).status, 401);
    const redir = await call('GET', '/', { headers: { Accept: 'text/html' } });
    assert.equal(redir.status, 302);
    assert.match(redir.headers.get('location'), /^\/login/);
    assert.equal((await call('GET', '/login')).status, 200);
    assert.equal((await login('x', 'bad')).r.status, 401);

    const admin = (await login('Jared', 'adm')).cookie;
    const crew = (await login('Sam', 'crew')).cookie;
    // only the admin adds shows or picks the open one; the crew edit the show they are given
    assert.equal((await call('POST', '/api/projects', { cookie: crew, body: { name: 'No' } })).status, 403);
    const created = await call('POST', '/api/projects', { cookie: admin, body: { name: 'Test Show' } });
    assert.equal(created.status, 201);
    assert.equal((await call('POST', '/api/active', { cookie: crew, body: { id: created.json.id } })).status, 403);
    const id = created.json.id;
    created.json.channels = [{ id: 'c1', name: 'Cam 1' }];
    assert.equal((await call('PUT', `/api/projects/${id}`, { cookie: crew, body: created.json })).status, 200);

    // crew can't see the log or the admin page, admin can
    assert.equal((await call('GET', '/api/admin/logs', { cookie: crew })).status, 403);
    const logs = await call('GET', '/api/admin/logs', { cookie: admin });
    assert.equal(logs.status, 200);
    assert.ok(logs.json.some(e => e.type === 'project.update' && e.actor === 'Sam' && /channels \+1/.test(e.summary)));
    assert.ok(logs.json.some(e => e.type === 'auth.fail'));

    // patch access: one show, one password
    const set = await call('POST', `/api/admin/access/${id}`, { cookie: admin, body: {} });
    assert.equal(set.status, 200);
    const patchLogin = await login('Pat', set.json.password, id);
    assert.equal(patchLogin.r.status, 200);
    const pc = patchLogin.cookie;
    assert.equal((await call('GET', `/api/projects/${id}`, { cookie: pc })).status, 200);
    assert.equal((await call('GET', '/api/projects', { cookie: pc })).status, 403);
    assert.equal((await call('PUT', `/api/projects/${id}`, { cookie: pc, body: {} })).status, 403);
    assert.equal((await call('GET', '/api/admin/logs', { cookie: pc })).status, 403);
    assert.equal((await call('GET', `/p/${id}`, { cookie: pc })).status, 200);
    assert.equal((await call('GET', '/', { cookie: pc })).status, 302);
    assert.equal((await call('POST', `/api/projects/${id}/patch/c1`, { cookie: pc, body: { done: true } })).status, 200);
    assert.ok((await call('GET', '/api/admin/logs?type=patch', { cookie: admin })).json.some(e => e.actor === 'Pat'));
    // a cross-site page can't write with a signed-in browser
    assert.equal((await call('PUT', `/api/projects/${id}`, { cookie: crew, body: {}, headers: { Origin: 'https://evil.example' } })).status, 403);

    // admin changes the crew password from the admin page; the old one stops working
    assert.equal((await call('POST', '/api/admin/passwords/crew', { cookie: crew, body: { password: 'zzzzzz' } })).status, 403);
    assert.equal((await call('POST', '/api/admin/passwords/crew', { cookie: admin, body: { password: 'brandnew1' } })).status, 200);
    assert.equal((await call('GET', '/api/projects', { cookie: crew })).status, 401);
    assert.equal((await login('Sam', 'crew')).r.status, 401);
    assert.equal((await login('Sam', 'brandnew1')).r.status, 200);
    const adm2 = await call('POST', '/api/admin/passwords/admin', { cookie: admin, body: { password: 'newadmin1' } });
    assert.equal(adm2.status, 200);
    const keep = adm2.headers.get('set-cookie').split(';')[0];
    assert.equal((await call('GET', '/api/admin/logs', { cookie: keep })).status, 200);
    assert.equal((await call('GET', '/api/admin/logs', { cookie: admin })).status, 401);

    // turning it off signs the phone out
    await call('DELETE', `/api/admin/access/${id}`, { cookie: keep });
    assert.equal((await call('GET', `/api/projects/${id}`, { cookie: pc })).status, 401);

    // security headers on everything, and guessing is slowed after 5 misses
    const page = await call('GET', '/login');
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    for (let i = 0; i < 5; i++) await login('Eve', 'wrong-guess');
    assert.equal((await login('Eve', 'brandnew1')).r.status, 429);
});

test('server: with no passwords set it behaves as before', async t => {
    const dir = tmp();
    const port = 20000 + Math.floor(Math.random() * 20000);
    const env = { ...process.env, PORT: String(port), OFP_DATA: dir, HOST: '127.0.0.1' };
    delete env.OFP_ADMIN_PASSWORD;
    const child = spawn(process.execPath, ['server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env, stdio: 'ignore' });
    t.after(() => child.kill());
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 50; i++) { try { await fetch(`${base}/healthz`); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
    assert.equal((await fetch(`${base}/api/projects`)).status, 200);
    const r = await fetch(`${base}/api/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Local' }) });
    assert.equal(r.status, 201);
    const info = await (await fetch(`${base}/api/info`)).json();
    assert.equal(info.canEdit, true);
    assert.equal((await fetch(`${base}/admin`)).status, 200);
});
