import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createChat } from '../chat.js';

const admin = { name: 'Jared', role: 'admin' }, crew = { name: 'Sam Lee', role: 'crew' }, other = { name: 'Mike', role: 'crew' };
const fresh = () => createChat(fs.mkdtempSync(path.join(os.tmpdir(), 'eic-chat-')));

test('chat: send, and mentions of names, roles and everyone from any login', () => {
    const c = fresh();
    assert.equal(c.post('s', crew, '   ').status, 400);
    const a = c.post('s', crew, 'hello @Jared and @mike', ['Jared', 'Mike']).msg;
    assert.deepEqual(a.pings, ['Jared', 'Mike']);
    assert.deepEqual(c.post('s', admin, '@Sam @SamLee go', []).msg.pings, ['Sam Lee']);    // first name, and the full name with no space
    assert.deepEqual(c.post('s', crew, '@everyone lunch').msg.pings, ['*']);               // crew can ping everyone too
    assert.deepEqual(c.post('s', crew, '@admin TX 3 is dark, @CREW hold').msg.pings, ['role:admin', 'role:crew']);
    assert.deepEqual(c.post('s', crew, '@JARED you there', ['jared']).msg.pings, ['Jared']);  // capitals don't matter
    assert.equal(c.list('s').length, 5);
});

test('chat: one reaction per person, pins for the admin, delete your own', () => {
    const c = fresh();
    const id = c.post('s', crew, 'TX 3 is dark').msg.id;
    assert.deepEqual(c.react('s', other, id, '👀').msg.reactions, { '👀': ['Mike'] });
    assert.deepEqual(c.react('s', other, id, '✅').msg.reactions, { '✅': ['Mike'] });      // moves, never two
    assert.equal(c.react('s', other, id, '✅').msg.reactions, undefined);                  // the same again takes it off
    assert.equal(c.react('s', other, id, '🍕').status, 400);
    assert.equal(c.pin('s', crew, id, true).status, 403);
    assert.equal(c.pin('s', admin, id, true).msg.pinned, true);
    assert.equal(c.remove('s', other, id).status, 403);
    const gone = c.remove('s', crew, id).msg;
    assert.equal(gone.deleted, true); assert.equal(gone.text, ''); assert.equal(gone.pinned, undefined);
    assert.equal(c.remove('s', admin, c.post('s', other, 'oops').msg.id).msg.deleted, true);
});

test('chat: a pasted screenshot is kept as a JPEG and goes when the message is deleted', () => {
    const c = fresh();
    const jpg = 'data:image/jpeg;base64,' + Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3]).toString('base64');
    assert.equal(c.post('s', crew, '', [], 'data:image/jpeg;base64,' + Buffer.from('<svg onload=x>').toString('base64')).status, 400);
    assert.equal(c.post('s', crew, '', [], 'data:text/html;base64,AAAA').status, 400);
    const m = c.post('s', crew, '', [], jpg).msg;
    assert.equal(m.img, true); assert.equal(m.text, '');
    assert.ok(fs.existsSync(c.imgFile('s', m.id)));
    c.remove('s', crew, m.id);
    assert.ok(!fs.existsSync(c.imgFile('s', m.id)));
});

test('chat: 30 messages a minute, then it says slow down', () => {
    const c = fresh();
    for (let i = 0; i < 30; i++) assert.ok(c.post('s', crew, `m${i}`).msg);
    assert.equal(c.post('s', crew, 'one more').status, 429);
    assert.ok(c.post('s', other, 'someone else is fine').msg);
});
