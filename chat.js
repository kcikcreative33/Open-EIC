// Open EIC - event chat. One conversation per show, kept in data/chat as one
// JSON object per line. Mentions, reactions, pins and deletes, after the crew
// chat in Where's The Flow (Ben's guide, 2026-12-21).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const REACTIONS = ['👍', '👎', '✅', '❤️', '😂', '👀', '❓'];
const MAX_IMG = 3 * 1024 * 1024;
const MAX_TEXT = 1000, PAGE = 300, MAX_PINS = 50, MAX_PINGS = 20;
const EVERYONE = new Set(['everyone', 'all', 'here']);
const ROLES = new Set(['admin', 'crew']);

export function createChat(dir, now = () => new Date()) {
    const fileOf = show => path.join(dir, `${show}.jsonl`);
    function all(show) {
        let lines = [];
        try { lines = fs.readFileSync(fileOf(show), 'utf8').split('\n').filter(Boolean); } catch { /* none yet */ }
        const out = [];
        for (const l of lines) { try { const m = JSON.parse(l); if (!m.id) m.id = `old-${out.length}`; out.push(m); } catch { /* a torn line */ } }
        return out;
    }
    function write(show, msgs) {
        fs.mkdirSync(dir, { recursive: true });
        const tmp = `${fileOf(show)}.tmp`;
        fs.writeFileSync(tmp, msgs.map(m => JSON.stringify(m)).join('\n') + (msgs.length ? '\n' : ''));
        fs.renameSync(tmp, fileOf(show));
    }
    const list = show => all(show).slice(-PAGE);
    // a pasted screenshot: the browser sends a JPEG, kept beside the chat as <show>-<message>.jpg
    const imgFile = (show, id) => path.join(dir, 'img', `${show}-${id}.jpg`);
    function imageOf(data) {
        const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ''));
        if (!m) return { error: 'That picture could not be read.', status: 400 };
        const buf = Buffer.from(m[1], 'base64');
        if (buf.length > MAX_IMG) return { error: 'That picture is too big.', status: 413 };
        if (buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8 || buf[2] !== 0xFF) return { error: 'That picture could not be read.', status: 400 };
        return { buf };
    }

    // flood limits: 30 messages a minute, 60 reactions / pins / deletes a minute, per person
    const hits = new Map();
    function allow(who, kind, max) {
        const k = `${kind}|${who}`, t = now().getTime();
        const a = (hits.get(k) || []).filter(x => t - x < 60000);
        if (a.length >= max) { hits.set(k, a); return false; }
        a.push(t); hits.set(k, a); return true;
    }

    // who a message pings, from anyone signed in: @everyone / @all, @admin or
    // @crew (everyone with that login), and @Name (a name seen in this chat or
    // online now; capitals and spaces don't matter)
    function pingsOf(text, by, known) {
        const out = new Set();
        const names = new Map();
        for (const n of known.filter(Boolean)) { const k = String(n).replace(/\s+/g, '').toLowerCase(); if (!names.has(k)) names.set(k, n); }
        for (const m of String(text).matchAll(/@([\p{L}\p{N}_.-]{1,40})/gu)) {
            const w = m[1].toLowerCase();
            if (EVERYONE.has(w)) { out.add('*'); continue; }
            if (ROLES.has(w) && !names.has(w)) { out.add(`role:${w}`); continue; }
            let hit = names.get(w);
            if (!hit) {   // a first name, when only one person has it
                const firsts = known.filter(n => n && String(n).split(/\s+/)[0].toLowerCase() === w);
                if (new Set(firsts.map(n => String(n).toLowerCase())).size === 1) hit = firsts[0];
            }
            if (hit) out.add(hit);
            if (out.size >= MAX_PINGS) break;
        }
        return [...out];
    }

    function post(show, by, text, online = [], image = null) {
        const t = String(text || '').trim().slice(0, MAX_TEXT);
        const pic = image ? imageOf(image) : null;
        if (pic && pic.error) return pic;
        if (!t && !pic) return { error: 'Type a message.', status: 400 };
        if (!allow(by.name, 'msg', 30)) return { error: 'Slow down: 30 messages a minute.', status: 429 };
        const msgs = all(show);
        const known = [...new Set([...msgs.map(m => m.name), ...online])];
        const msg = { id: crypto.randomBytes(6).toString('hex'), t: now().toISOString(), name: by.name, role: by.role || null, text: t };
        const pings = pingsOf(t, by, known);
        if (pings.length) msg.pings = pings;
        fs.mkdirSync(path.join(dir, 'img'), { recursive: true });
        if (pic) { fs.writeFileSync(imgFile(show, msg.id), pic.buf); msg.img = true; }
        fs.appendFileSync(fileOf(show), JSON.stringify(msg) + '\n');
        return { msg };
    }
    function change(show, by, id, fn) {
        if (!allow(by.name, 'act', 60)) return { error: 'Slow down a little.', status: 429 };
        const msgs = all(show), msg = msgs.find(m => m.id === id);
        if (!msg) return { error: 'No such message.', status: 404 };
        const r = fn(msg, msgs);
        if (r && r.error) return r;
        write(show, msgs);
        return { msg };
    }
    // one reaction per person per message; the same one again takes it off
    const react = (show, by, id, emoji) => change(show, by, id, msg => {
        if (!REACTIONS.includes(emoji)) return { error: 'Not a reaction.', status: 400 };
        if (msg.deleted) return { error: 'That message was deleted.', status: 400 };
        const r = msg.reactions || {}, had = (r[emoji] || []).includes(by.name);
        for (const e of Object.keys(r)) { r[e] = r[e].filter(n => n !== by.name); if (!r[e].length) delete r[e]; }
        if (!had) r[emoji] = [...(r[emoji] || []), by.name];
        if (Object.keys(r).length) msg.reactions = r; else delete msg.reactions;
    });
    const pin = (show, by, id, on) => change(show, by, id, (msg, msgs) => {
        if (by.role !== 'admin') return { error: 'Only the admin can pin.', status: 403 };
        if (on && !msg.pinned && msgs.filter(m => m.pinned).length >= MAX_PINS) return { error: `Up to ${MAX_PINS} pins.`, status: 400 };
        if (on && !msg.deleted) msg.pinned = true; else delete msg.pinned;
    });
    // your own, or anyone's for the admin; no text is kept
    const remove = (show, by, id) => change(show, by, id, msg => {
        if (by.role !== 'admin' && msg.name !== by.name) return { error: 'You can delete your own messages.', status: 403 };
        msg.text = ''; msg.deleted = true; delete msg.pings; delete msg.reactions; delete msg.pinned;
        if (msg.img) { try { fs.unlinkSync(imgFile(show, msg.id)); } catch { /* already gone */ } delete msg.img; }
    });
    return { list, post, react, pin, remove, imgFile };
}
