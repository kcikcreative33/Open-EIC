// Open EIC - the activity log. One JSON object per line, one file a month,
// kept in data/logs. Works with or without login (without it, everything is
// logged as "local"). Useful for "who changed that?" and for debugging.
import fs from 'node:fs';
import path from 'node:path';

export function createActivity(dir, now = () => new Date()) {
    fs.mkdirSync(dir, { recursive: true });
    const fileFor = d => path.join(dir, `activity-${d.toISOString().slice(0, 7)}.jsonl`);

    function log(entry) {
        const t = now();
        const line = JSON.stringify({ t: t.toISOString(), ...entry });
        try { fs.appendFileSync(fileFor(t), line + '\n'); } catch (e) { console.error('activity log:', e.message); }
        // and to the server's own output, so the host's log viewer (Railway) shows it too
        if (process.env.OFP_LOG_STDOUT !== '0') console.log(`[activity] ${line}`);
    }

    function files() {
        try { return fs.readdirSync(dir).filter(f => /^activity-\d{4}-\d{2}\.jsonl$/.test(f)).sort().reverse(); }
        catch { return []; }
    }

    // Newest first. Filters are all optional.
    function read({ limit = 200, actor, type, show, q } = {}) {
        const out = [];
        const lim = Math.max(1, Math.min(2000, parseInt(limit, 10) || 200));
        const needle = q ? String(q).toLowerCase() : '';
        for (const f of files()) {
            const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
            for (let i = lines.length - 1; i >= 0; i--) {
                if (!lines[i]) continue;
                let e; try { e = JSON.parse(lines[i]); } catch { continue; }
                if (actor && e.actor !== actor) continue;
                if (type && !String(e.type || '').startsWith(type)) continue;
                if (show && e.show !== show) continue;
                if (needle && !lines[i].toLowerCase().includes(needle)) continue;
                out.push(e);
                if (out.length >= lim) return out;
            }
        }
        return out;
    }

    return { log, read };
}

// A short, human description of what a save changed: "cables +1 ~2, channels -1".
// Runs on every save, so each item is turned into text once, not once for the whole list
// and again for the comparison.
export function summarizeChange(prev, next) {
    const parts = [];
    const keys = new Set([...Object.keys(prev || {}), ...Object.keys(next || {})]);
    for (const k of keys) {
        if (['rev', 'updated', 'created', 'id'].includes(k)) continue;
        const a = prev ? prev[k] : undefined, b = next ? next[k] : undefined;
        if (Array.isArray(a) || Array.isArray(b)) {
            const A = Array.isArray(a) ? a : [], B = Array.isArray(b) ? b : [];
            const sa = A.map(x => JSON.stringify(x)), sb = B.map(x => JSON.stringify(x));
            if (Array.isArray(a) && Array.isArray(b) && sa.length === sb.length && sa.every((t, i) => t === sb[i])) continue;
            const byId = (arr, strs) => new Map(arr.flatMap((x, i) => (x && x.id ? [[x.id, strs[i]]] : [])));
            const ma = byId(A, sa), mb = byId(B, sb);
            if (ma.size !== A.length || mb.size !== B.length) { parts.push(`${k} changed`); continue; }
            let add = 0, del = 0, chg = 0;
            for (const [id, t] of mb) { if (!ma.has(id)) add++; else if (ma.get(id) !== t) chg++; }
            for (const id of ma.keys()) if (!mb.has(id)) del++;
            const bits = [add && `+${add}`, chg && `~${chg}`, del && `-${del}`].filter(Boolean);
            parts.push(bits.length ? `${k} ${bits.join(' ')}` : `${k} reordered`);
        } else {
            if (JSON.stringify(a) === JSON.stringify(b)) continue;
            if (typeof a !== 'object' && typeof b !== 'object') parts.push(k === 'name' ? `renamed "${a}" to "${b}"` : `${k} changed`);
            else parts.push(`${k} changed`);
        }
    }
    return parts.join(', ');
}
