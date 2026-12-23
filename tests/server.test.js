import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { summarizeChange } from '../activity.js';

// ---- the server, started for real on a spare port with an empty data folder ----------
const ROOT = path.dirname(new URL('../server.js', import.meta.url).pathname);
async function withServer(fn) {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'eic-test-'));
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', OFP_DATA: data, OFP_LOG_STDOUT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise((ok, bad) => { child.stdout.once('data', ok); child.once('exit', bad); });
    const get = (p, headers = {}, method = 'GET', body) => new Promise((ok, bad) => {
        const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: body ? { 'Content-Type': 'application/json', ...headers } : headers, agent: false }, res => {
            const c = []; res.on('data', d => c.push(d)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c) }));
        });
        r.on('error', bad); r.end(body ? JSON.stringify(body) : undefined);
    });
    try { await fn(get); } finally { child.kill(); fs.rmSync(data, { recursive: true, force: true }); }
}

test('app files are compressed, carry an ETag, and a repeat visit gets a 304', async () => {
    await withServer(async get => {
        const raw = fs.readFileSync(path.join(ROOT, 'public', 'app.js'));
        const plain = await get('/app.js');
        assert.equal(plain.status, 200);
        assert.equal(plain.headers['content-encoding'], undefined);
        assert.deepEqual(plain.body, raw);

        const gz = await get('/app.js', { 'Accept-Encoding': 'gzip' });
        assert.equal(gz.headers['content-encoding'], 'gzip');
        assert.deepEqual(zlib.gunzipSync(gz.body), raw);
        assert.ok(gz.body.length < raw.length / 2);

        const br = await get('/app.js', { 'Accept-Encoding': 'gzip, br' });
        assert.equal(br.headers['content-encoding'], 'br');
        assert.deepEqual(zlib.brotliDecompressSync(br.body), raw);

        const etag = plain.headers.etag;
        assert.ok(etag);
        const again = await get('/app.js', { 'If-None-Match': etag, 'Accept-Encoding': 'br' });
        assert.equal(again.status, 304);
        assert.equal(again.body.length, 0);
        assert.equal(plain.headers['cache-control'], 'no-cache');

        // a picture is sent as it is; a missing file and a folder are still 404
        const png = await get('/app-icon.png', { 'Accept-Encoding': 'gzip, br' });
        assert.equal(png.headers['content-encoding'], undefined);
        assert.equal((await get('/nope.js')).status, 404);
        assert.equal((await get('/vendor')).status, 404);
        assert.equal((await get('/../server.js')).status, 404);
    });
});

test('a show comes back whole, compressed or not, and shows the newest save', async () => {
    await withServer(async get => {
        const proj = { name: 'Cache test', locations: [], cables: [], channels: Array.from({ length: 200 }, (_, i) => ({ id: `c${i}`, name: `Signal ${i}` })) };
        const made = JSON.parse((await get('/api/projects', {}, 'POST', { name: 'Cache test', project: proj })).body);
        const url = `/api/projects/${made.id}`;
        const a = JSON.parse((await get(url)).body);
        assert.equal(a.channels.length, 200);
        const gz = await get(url, { 'Accept-Encoding': 'gzip' });
        assert.equal(gz.headers['content-encoding'], 'gzip');
        assert.deepEqual(JSON.parse(zlib.gunzipSync(gz.body)), a);
        // a save shows up at once, in the show and in the list of shows
        const saved = JSON.parse((await get(url, {}, 'PUT', { ...a, name: 'Renamed', channels: a.channels.slice(1) })).body);
        assert.equal(saved.rev, a.rev + 1);
        const b = JSON.parse(zlib.gunzipSync((await get(url, { 'Accept-Encoding': 'gzip' })).body));
        assert.equal(b.name, 'Renamed');
        assert.equal(b.channels.length, 199);
        const list = JSON.parse((await get('/api/projects')).body);
        assert.deepEqual(list.map(s => s.name), ['Renamed']);
        assert.equal(JSON.parse((await get('/api/active')).body).name, 'Renamed');
    });
});

test('a small answer is not compressed', async () => {
    await withServer(async get => {
        const r = await get('/api/info', { 'Accept-Encoding': 'gzip' });
        assert.equal(r.headers['content-encoding'], undefined);
        assert.equal(JSON.parse(r.body).app, 'Open EIC');
    });
});

// ---- what the activity log says a save changed ------------------------------------------
test('summarizeChange names what a save changed', () => {
    const base = { id: 's', rev: 1, name: 'A', channels: [{ id: 'a', v: 1 }, { id: 'b', v: 2 }], cables: [{ id: 'k' }], layout: { x: 1 } };
    const same = structuredClone(base);
    assert.equal(summarizeChange(base, same), '');
    assert.equal(summarizeChange(base, { ...same, name: 'B' }), 'renamed "A" to "B"');
    assert.equal(summarizeChange(base, { ...same, channels: [...same.channels, { id: 'c' }] }), 'channels +1');
    assert.equal(summarizeChange(base, { ...same, channels: [same.channels[0]] }), 'channels -1');
    assert.equal(summarizeChange(base, { ...same, channels: [{ id: 'a', v: 9 }, same.channels[1]] }), 'channels ~1');
    assert.equal(summarizeChange(base, { ...same, channels: [...same.channels].reverse() }), 'channels reordered');
    assert.equal(summarizeChange(base, { ...same, layout: { x: 2 } }), 'layout changed');
    assert.equal(summarizeChange(base, { ...same, cables: [], channels: [] }), 'channels -2, cables -1');
    assert.equal(summarizeChange({ ...base, extra: undefined }, { ...base, extra: [] }), 'extra reordered');   // as before: nothing against an empty list is still listed
});
