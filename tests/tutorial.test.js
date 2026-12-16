import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

test('the tutorial opens without a login and the show data stays locked', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofp-test-'));
    const port = 20000 + Math.floor(Math.random() * 20000);
    const root = path.resolve(import.meta.dirname, '..');
    const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
    const child = spawn(process.execPath, ['server.js'], { cwd: root, stdio: 'ignore',
        env: { ...process.env, PORT: String(port), OFP_DATA: dir, OFP_ADMIN_PASSWORD: 'adm', OFP_CREW_PASSWORD: 'crew', HOST: '127.0.0.1' } });
    t.after(() => child.kill());
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 50; i++) { try { await fetch(`${base}/healthz`); break; } catch { await new Promise(r => setTimeout(r, 100)); } }

    const page = await fetch(`${base}/tutorial`, { headers: { Accept: 'text/html' } });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /Open EIC · Tutorial/);
    assert.ok(html.includes(`content="${version}"`), 'the page carries the running version');
    // the files the sandboxed app runs on are open too
    for (const f of ['/tutorial.js', '/tutorial.css', '/app.js', '/app.css', '/render.js', '/shared.js', '/patchui.js', '/vendor/qrcode.js']) {
        assert.equal((await fetch(base + f)).status, 200, f);
    }
    // but nothing about the real shows is
    assert.equal((await fetch(`${base}/api/projects`)).status, 401);
    assert.equal((await fetch(`${base}/api/info`)).status, 401);
    assert.equal((await fetch(`${base}/events`)).status, 401);
    const home = await fetch(`${base}/`, { headers: { Accept: 'text/html' }, redirect: 'manual' });
    assert.equal(home.status, 302);
    assert.equal((await fetch(`${base}/tutorial/`, { redirect: 'manual' })).headers.get('location'), '/tutorial');
});
