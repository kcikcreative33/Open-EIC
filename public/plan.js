// Open EIC - PLAN mode: the main screen, the whole show as one node graph
// (the look and the moves of the Fiber Plan tab in LED Raster Designer 1.8).
//
//   LEFT PANEL  add a fiber (TAC 4 / 8 / 12 / 24), add a signal, locations,
//               fibers, undo / redo, VIEW PAPERWORK;
//   CANVAS      a dotted grid. Every location is a dashed zone, left to right.
//               Devices (the gear a signal plugs into) stand in the zone of
//               their location with a dot for each port. Every fiber is a white
//               box you drag anywhere, a coloured dot for each strand in use on
//               both edges and an "N spare" pill under it. Wires run from port
//               to strand in the strand's colour;
//   RIGHT       an inspector: counts, issues, and the fiber you picked.
//
// It owns no data. It reads the show's locations / cables / channels and every
// edit goes through the functions the paperwork uses (hooks from app.js), so the
// diagram, strand map, Patch mode and the phone view stay exactly as they were.
//
// Moves: drag a port dot onto a fiber (or onto one of its strands) to patch it
// there; drag a strand dot onto a port to move that signal; drag a fiber, a
// device or a zone-less spot around freely; click the spare pill to show every
// strand; double-click a fiber for its actions, a device to edit it.
import { esc, patchSignal, strandSwatch, strandName, cableTitle, endLocation, cableEndOf, channelTypeOf, endPatched, pickStrands, lengthText, MODES, signalFits, inputEnd, strandsAtEnd } from './shared.js';

// sized for text half again as big as the sheets' (Jared, 2026-12-20)
export const ZONE_W = 440, NODE_W = 340, HEAD_H = 46, ROW_H = 36, NODE_GAP = 26;
export const ZONE_HEAD = 52, TOP = 70, PAD = 24, ZONE_MIN_W = 300, ZONE_MIN_H = 190;
export const BAR_H = 44, BAR_GAP = 10;
export const FW = 250, F_PAD = 18, F_ROW = 20, F_MINH = 150, F_GAP = 36;

const tone = s => { const k = (s - 1) % 12; return k === 7 ? 'k' : k === 5 ? 'w' : ''; };   // black and white strands need an outline
const nodeKey = (loc, name) => `${loc}|${name}`;
const fiberKey = id => `fiber:${id}`;
const zoneKey = id => `loc:${id}`;

// Everything the drawing needs, with no DOM. `pos` holds what a person has
// dragged ({ key: {x, y} }); `open` is the set of fibers showing every strand.
export function planModel(project, result, pos, open) {
    pos = pos || {}; open = open || new Set();
    // locations are free rectangles (drag one where it sits on the map; pull its corner to resize)
    const num = v => Number.isFinite(v) ? v : null;
    const locs = (project.locations || []).map((l, i) => {
        const o = pos[zoneKey(l.id)] || {};
        return { id: l.id, name: l.name || '?', i, x: num(o.x) ?? PAD + i * ZONE_W, y: num(o.y) ?? 10,
            w: Math.max(ZONE_MIN_W, num(o.w) ?? ZONE_W - 14), h: num(o.h), auto: num(o.h) == null, autoW: num(o.w) == null };
    });
    const locOf = new Map(locs.map(l => [l.id, l]));
    const cables = (project.cables || []).filter(c => locOf.has(c.fromLoc) && locOf.has(c.toLoc));
    const cableOf = new Map(cables.map(c => [c.id, c]));
    const usage = (result && result.usage) || {};
    const nodes = new Map(), ports = [];
    let unplaced = 0, unpatched = 0;
    // barrels that join one fiber's strand to another's: drawn in the middle of their location, wires pass through
    const barrelRows = [];
    for (const rows of ((result && result.barrels && result.barrels.byLoc) || new Map()).values())
        for (const r of rows) if (r.kind === 'join' && locOf.has(r.loc) && cableOf.has(r.cable.id) && cableOf.has(r.cable2.id)) barrelRows.push(r);
    const joined = new Set(barrelRows.flatMap(r => r.ends.map(([c, e]) => `${c}|${e}`)));

    for (const ch of project.channels || []) {
        const asg = result.assignments && result.assignments[ch.id];
        const c = cableOf.get(asg ? asg.cableId : ch.cableId);
        if (!c && ch.homeLoc && locOf.has(ch.homeLoc)) {        // added at a location, not on a fiber yet: its port waits on the device
            const loc = ch.homeLoc, name = String(ch.aName || '').trim() || String(locOf.get(loc).name || '').toUpperCase() || '?';
            const key = nodeKey(loc, name);
            if (!nodes.has(key)) nodes.set(key, { key, loc, name, ports: [], x: 0, y: 0, w: NODE_W, h: 0 });
            const p = { id: `${ch.id}|a`, ch, le: 'a', cable: null, ce: null, strands: [], loc, side: 'r', node: key, x: 0, y: 0, loose: true,
                label: String(ch.aPort || '').trim() || ch.name || 'port' };
            nodes.get(key).ports.push(p); ports.push(p); unpatched++;
            continue;
        }
        if (!c) { unplaced++; continue; }
        const strands = asg ? asg.strands : (ch.assigned || []);
        for (const le of ['a', 'b']) {
            if (joined.has(`${ch.id}|${le}`)) continue;
            const loc = asg ? endLocation(project, result, ch, le) : (le === 'a' ? c.fromLoc : c.toLoc);
            if (!locOf.has(loc)) continue;
            const ce = asg ? cableEndOf(asg, le) : le;
            const name = String(ch[le + 'Name'] || '').trim() || String((locOf.get(loc) || {}).name || '').toUpperCase() || '?';
            const key = nodeKey(loc, name);
            if (!nodes.has(key)) nodes.set(key, { key, loc, name, ports: [], x: 0, y: 0, w: NODE_W, h: 0 });
            const p = { id: `${ch.id}|${le}`, ch, le, cable: c, ce, strands, loc, side: 'r', node: key, x: 0, y: 0,
                label: String(ch[le + 'Port'] || '').trim() || ch.name || 'port' };
            nodes.get(key).ports.push(p);
            ports.push(p);
        }
    }

    // devices: stacked down their zone, then wherever they were dragged
    const stack = new Map(locs.map(l => [l.id, l.y + TOP]));
    let bottom = TOP;
    const barrels = [];
    for (const z of locs) {
        const rows = barrelRows.filter(r => r.loc === z.id);
        if (!rows.length) continue;
        let y = z.y + TOP, last = '';
        // a barrel is as wide as its text; a location nobody has resized grows to hold it
        const est = r => Math.max(270, Math.ceil(64 + (strandName(r.strand, r.cable).length + strandName(r.strand2, r.cable2).length) * 10.5 + 92));
        if (z.autoW) z.w = Math.max(z.w, Math.max(...rows.map(est)) + 28);
        for (const r of rows) {
            const g = `${r.ch.id}|${r.other.id}`;
            if (last && g !== last) y += BAR_GAP;
            last = g;
            // keyed by the strand's place in its signal, not its number, so a barrel stays where it was dragged when the strand changes
            const idx = (result.assignments[r.ch.id] || { strands: [] }).strands.indexOf(r.strand);
            const bw = est(r), key = `bar:${r.ch.id}|${r.le}|#${idx}`, o = pos[key] || pos[`bar:${r.ch.id}|${r.le}|${r.strand}`];
            barrels.push({ key, row: r, loc: z.id, x: o && Number.isFinite(o.dx) ? z.x + o.dx : z.x + (z.w - bw) / 2, y: o && Number.isFinite(o.dy) ? z.y + o.dy : y, w: bw, h: BAR_H });
            y += BAR_H + 2;
        }
        stack.set(z.id, y + NODE_GAP);
        z.fit = Math.max(z.fit || 0, y + 26 - z.y);
    }
    for (const n of nodes.values()) {
        // ports with the same name before a number (TX 1, TX 2 ... TX 10) run in number order, top to
        // bottom; each such group stands where its lowest strand puts it
        const first = p => Math.min(...(p.strands.length ? p.strands : [999]));
        const pre = p => { const m = /^(.*?)\s*\d+\s*$/.exec(p.label); return m ? m[1].toUpperCase() : null; };
        const gFirst = new Map();
        for (const p of n.ports) { const k = pre(p) ?? `#${p.id}`; gFirst.set(k, Math.min(gFirst.get(k) ?? 999, first(p))); }
        const gk = p => pre(p) ?? `#${p.id}`;
        // groups in a fixed order on every device: TX, RX, cameras, audio, network, the rest, LED last
        const cat = p => {
            const t = String(p.ch.type || ''), lab = String(p.label || '').toUpperCase();
            if (/^LED/i.test(t) || /^LED/.test(lab)) return 7;
            if (/^TX\b/.test(lab)) return 0;
            if (/^RX\b/.test(lab)) return 1;
            if (p.ch.flow === 'a2b' || p.ch.flow === 'b2a') return (p.ch.flow === 'a2b') === (p.le === 'a') ? 0 : 1;
            if (t.startsWith('sdi')) return 2;
            if (t === 'camera') return 3;
            if (['audio', 'dante', 'madi', 'intercom'].includes(t)) return 4;
            if (['network', 'sfp', 'sfp-bidi', 'qsfp'].includes(t)) return 5;
            return 6;
        };
        n.ports.sort((p, q) => cat(p) - cat(q)
            || (pre(p) === null) - (pre(q) === null)                       // named groups (AUDIO A, AUDIO B) in name order
            || (pre(p) !== null && pre(q) !== null ? pre(p).localeCompare(pre(q), undefined, { numeric: true }) : 0)
            || gFirst.get(gk(p)) - gFirst.get(gk(q)) || (gk(p) < gk(q) ? -1 : gk(p) > gk(q) ? 1 : 0)
            || (pre(p) !== null ? p.label.localeCompare(q.label, undefined, { numeric: true }) : 0) || first(p) - first(q));
        n.ports.forEach(p => { p.rows = p.strands.length >= 2 && p.strands.length <= 4 ? p.strands.length : 1; });   // a duplex (camera) shows one fiber port per strand
        n.h = HEAD_H + n.ports.reduce((t, p) => t + p.rows * ROW_H, 0) + 8;
        const z = locOf.get(n.loc), sy = stack.get(n.loc);
        n.x = z.x + (z.w - n.w) / 2; n.y = sy; stack.set(n.loc, sy + n.h + NODE_GAP);
        // a device that was dragged is kept as an offset from its location, so it moves with it
        const o = pos[n.key];
        if (o && Number.isFinite(o.dx) && Number.isFinite(o.dy)) { n.x = z.x + o.dx; n.y = z.y + o.dy; }
        z.fit = Math.max(z.fit || 0, n.y + n.h + 26 - z.y);
    }
    // a location always holds what is in it: shrunk smaller than its devices and barrels, or
    // with one dragged past its edge, it grows to take them in again (its resize corner then
    // never ends up hidden behind a device)
    for (const z of locs) {
        let r = z.x + ZONE_MIN_W, b = z.y + ZONE_MIN_H;
        for (const q of [...nodes.values(), ...barrels]) if (q.loc === z.id) { r = Math.max(r, q.x + q.w + 18); b = Math.max(b, q.y + q.h + 22); }
        z.minW = r - z.x; z.minH = b - z.y;
        z.w = Math.max(z.w, z.minW);
        if (!z.auto) z.h = Math.max(z.h, z.minH);
    }
    for (const z of locs) { if (z.auto) z.h = Math.max(ZONE_MIN_H, z.fit || 0, z.minH); bottom = Math.max(bottom, z.y + z.h); }

    // fibers: a white box, the strands in use on its edges
    const col = new Map();
    let fbottom = bottom, fright = 0;
    const fibers = cables.map(c => {
        const u = usage[c.id] || {};
        const used = Object.keys(u).map(Number);
        const bad = (c.bad || []).map(Number);
        const showAll = open.has(c.id) || c.strands <= 6;
        const shown = showAll ? Array.from({ length: c.strands }, (_, i) => i + 1)
            : [...new Set([...used, ...bad])].filter(s => s >= 1 && s <= c.strands).sort((a, b) => a - b);
        const idx = new Map(shown.map((s, k) => [s, k]));
        const a = locOf.get(c.fromLoc), b = locOf.get(c.toLoc);
        // the box is tall enough for all its text: a long name wraps onto more lines
        const nl = (t, cpl) => Math.max(1, Math.ceil((String(t || '').length + 3) / cpl));
        const textH = 50 + nl(c.name || 'Fiber', 15) * 23 + (nl(a.name, 19) + nl(b.name, 19)) * 20 + 18 + nl(cableTitle(c), 17) * 22 + 3 * 21;
        const h = Math.max(F_MINH, F_PAD * 2 + shown.length * F_ROW + 6, textH);
        const mid = (a.x + a.w / 2 + b.x + b.w / 2) / 2 - FW / 2;
        const k = Math.round(mid / 20);
        const y0 = col.get(k) ?? (bottom + 50);
        let x = mid, y = y0;
        col.set(k, y0 + h + F_GAP + 22);
        const o = pos[fiberKey(c.id)];
        if (o && Number.isFinite(o.x) && Number.isFinite(o.y)) { x = o.x; y = o.y; }
        fbottom = Math.max(fbottom, y + h + 30); fright = Math.max(fright, x + FW);
        return { cable: c, x, y, w: FW, h, shown, idx, spare: c.strands - shown.length, used: used.length, bad: bad.length, open: open.has(c.id) };
    });
    const fOf = new Map(fibers.map(f => [f.cable.id, f]));
    const dotXY = (cableId, end, s) => {
        const f = fOf.get(cableId); if (!f) return null;
        const k = f.idx.get(s); if (k == null) return null;
        return { x: end === 'a' ? f.x : f.x + f.w, y: f.y + F_PAD + k * F_ROW + F_ROW / 2 };
    };

    // ports face the fiber they ride, then the wires
    const wires = [];
    for (const p of ports) {
        const n = nodes.get(p.node);
        const t = p.strands.length ? dotXY(p.cable.id, p.ce, p.strands[0]) : null;
        p.side = t ? (t.x > n.x + n.w / 2 ? 'r' : 'l') : 'r';      // every port, cameras too, faces the fiber it is patched to
    }
    for (const n of nodes.values()) {
        let yy = n.y + HEAD_H;
        for (const p of n.ports) { p.y = yy + ROW_H / 2; yy += p.rows * ROW_H; p.x = p.side === 'r' ? n.x + n.w : n.x; }
    }
    for (const p of ports) {
        // a duplex pair crosses over: at the far end the port's first dot (its TX)
        // takes the pair's second strand, as the paperwork draws it
        const shown = p.strands.length > 12 ? p.strands.slice(0, 1) : strandsAtEnd(p.ch, p.strands, p.le).map(r => r.strand);
        for (const [si, s] of shown.entries()) {
            const t = dotXY(p.cable.id, p.ce, s);
            if (t) wires.push({ port: p, chId: p.ch.id, side: p.side, strand: s, end: p.ce, x1: p.x, y1: p.y + (p.rows > 1 ? si * ROW_H : 0), tone: tone(s), x2: t.x, y2: t.y, color: strandSwatch(s, p.cable).base });
        }
    }
    const dotEnd = r => ({ a: cableEndOf(result.assignments[r.ch.id], r.le), b: cableEndOf(result.assignments[r.other.id], r.ole) });
    for (const b of barrels) {
        const r = b.row, e = dotEnd(r);
        const t1 = dotXY(r.cable.id, e.a, r.strand), t2 = dotXY(r.cable2.id, e.b, r.strand2);
        b.cy = b.y + b.h / 2;
        // the strand whose fiber sits nearer the left goes in on the left, the other on the right
        // each fiber gets its own dot, on the side that faces it (both on the right when both fibers are)
        const mid = b.x + b.w / 2;
        const sd1 = t1 && t1.x < mid ? 'l' : 'r', sd2 = t2 && t2.x < mid ? 'l' : 'r';
        b.flip = sd1 === 'r' && sd2 === 'l';
        const same = sd1 === sd2;
        b.d1 = { side: sd1, dy: same ? -7 : 0 }; b.d2 = { side: sd2, dy: same ? 7 : 0 };
        const bx1 = sd1 === 'r' ? b.x + b.w : b.x, bx2 = sd2 === 'r' ? b.x + b.w : b.x;
        if (t1) wires.push({ barrel: b, chId: r.ch.id, side: sd1, strand: r.strand, end: e.a, tone: tone(r.strand), x1: bx1, y1: b.cy + b.d1.dy, x2: t1.x, y2: t1.y, color: strandSwatch(r.strand, r.cable).base });
        if (t2) wires.push({ barrel: b, chId: r.other.id, side: sd2, strand: r.strand2, end: e.b, tone: tone(r.strand2), x1: bx2, y1: b.cy + b.d2.dy, x2: t2.x, y2: t2.y, color: strandSwatch(r.strand2, r.cable2).base });
    }
    const width = Math.max(PAD * 2 + 3 * ZONE_W, fright + 60, ...locs.map(z => z.x + z.w + 40), ...[...nodes.values()].map(n => n.x + n.w + 40));
    const height = Math.max(fbottom + 40, bottom + 120, 520);
    return { locs, nodes: [...nodes.values()], ports, barrels, fibers, wires, width, height, unplaced, unpatched, dotXY };
}

// ---- the DOM --------------------------------------------------------------
const posKey = project => `ofp.plan.pos:${project.id || project.name}`;
// Where boxes were dragged is part of the show (project.layout), so everyone
// with it open sees the same plan. A show from before that takes the layout
// this browser had kept for it.
function loadPos(project) {
    if (project.layout && typeof project.layout === 'object') return project.layout;
    try { return JSON.parse(localStorage.getItem(posKey(project)) || '{}') || {}; } catch { return {}; }
}
function savePos(project, pos) { project.layout = pos; }

const look = () => { try { return localStorage.getItem('ofp.plan.look') === 'paper' ? 'paper' : 'dark'; } catch { return 'dark'; } };
const setLook = v => { try { localStorage.setItem('ofp.plan.look', v); } catch { /* private window */ } };
let sel = null;                 // { kind: 'fiber' | 'node', id } - lit, the rest dims
const openFibers = new Set();   // fibers showing every strand
let scrollAt = { x: 0, y: 0 };
let forceScroll = null;          // set when a zoom wants the view to land somewhere exact
const ZMIN = 0.15, ZMAX = 2.5;
let zoom = (() => { try { const z = parseFloat(localStorage.getItem('ofp.plan.zoom')); return z >= ZMIN && z <= ZMAX ? z : 1; } catch { return 1; } })();
let spaceDown = false;
const multi = new Set();         // keys of the things picked together by the marquee
let multiFor = '';
let escHook = null;
let fold = (() => { try { return localStorage.getItem('ofp.plan.fold') || ''; } catch { return ''; } })();   // 'l', 'r' or 'lr': side panels folded away
let findTimer = null;
let findText = '';      // the search box: signals whose name has this in it light up, the rest dim
let sgPick = [];        // shift-clicked signal +'s: ['chId|le', ...], typed together as 'Robo >'
let routing = null;     // a click-by-click route: { src, from, at, label, via: [fiber ids] }
const ms = k => (multi.has(k) ? ' msel' : '');
if (typeof window !== 'undefined' && !window.__plSpace) {
    window.__plSpace = true;
    const typing = e => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    const flag = on => document.body.classList.toggle('pl-space', on && !!document.querySelector('.pl-scroll'));
    window.addEventListener('keydown', e => {
        if (e.code !== 'Space' || typing(e) || !document.querySelector('.pl-scroll')) return;
        e.preventDefault(); spaceDown = true; flag(true);
    });
    window.addEventListener('keyup', e => { if (e.code === 'Space') { spaceDown = false; flag(false); } });
    window.addEventListener('blur', () => { spaceDown = false; flag(false); });
    window.addEventListener('keydown', e => { if (e.code === 'Escape' && escHook) escHook(); });
}
const setZoom = z => { zoom = Math.min(ZMAX, Math.max(ZMIN, z)); try { localStorage.setItem('ofp.plan.zoom', String(zoom)); } catch { /* private window */ } };

function leftPanel() {
    return `<aside class="pl-left noprint">
      <h4>FIBER PLAN</h4>
      <input type="search" class="pl-find" placeholder="Find a signal, e.g. Robo" value="${esc(findText)}" title="Type a signal, port or tag: its strands light up, the rest dim">
      <div class="pl-sec">+ ADD FIBER</div>
      <div class="pl-tacs">${[4, 8, 12, 24].map(n => `<button type="button" class="act-btn add" data-pl="tac" data-n="${n}">TAC ${n}</button>`).join('')}</div>
      <button type="button" class="act-btn add" data-pl="signal" title="Add a set of signals at one location, then drag each port onto a fiber"><b>+</b> ADD SIGNALS</button>
      <button type="button" class="act-btn add" data-pl="locations"><b>+</b> ADD LOCATION</button>
      <button type="button" class="act-btn" data-pl="locations">LOCATIONS</button>
      <button type="button" class="act-btn" data-pl="fibers">FIBERS</button>
      <button type="button" class="act-btn" data-pl="info">SHOW INFO</button>
      <div class="pl-pair"><button type="button" class="act-btn" data-pl="undo">↶ Undo</button><button type="button" class="act-btn" data-pl="redo">↷ Redo</button></div>
      <button type="button" class="act-btn" data-pl="look" title="Dark canvas with coloured wires, or the white paper look of the sheets">LOOK: ${look() === 'paper' ? 'PAPER' : 'DARK'}</button>
      <button type="button" class="act-btn" data-pl="tidy" title="Put the locations back in a row and forget where devices and fibers were dragged">RESET LAYOUT</button>
    </aside>`;
}

function rightPanel(m, ctx) {
    const { project, result } = ctx;
    const issues = (result.problems || []).filter(p => !p.unpatched).length;
    const usedStrands = Object.values(result.usage || {}).reduce((k, u) => k + Object.keys(u).length, 0);
    const row = (a, b, bad) => `<div class="pl-stat"><span>${a}</span><b${bad ? ' class="bad"' : ''}>${b}</b></div>`;
    let focus = '';
    const f = sel && sel.kind === 'fiber' && m.fibers.find(x => x.cable.id === sel.id);
    if (f) {
        const c = f.cable, len = lengthText(c);
        const on = (project.channels || []).filter(ch => ch.cableId === c.id);
        focus = `<div class="pl-focus"><h4>${esc(c.name || 'Fiber')}</h4>
          <div class="pl-sub">${esc(cableTitle(c))} · ${len ? esc(len) : '<em class="bad">no length</em>'}</div>
          ${row('STRANDS IN USE', `${f.used} / ${c.strands}`)}${row('BAD STRANDS', f.bad, f.bad)}
          ${on.length ? `<ul>${on.map(ch => `<li>${esc(ch.name || 'Signal')}</li>`).join('')}</ul>` : '<div class="pl-sub">Nothing on it yet. Drag a port dot onto it.</div>'}
          <button type="button" class="act-btn" data-pl="fiber-menu" data-id="${esc(c.id)}">Fiber actions…</button></div>`;
    }
    return `<aside class="pl-right noprint"><h4>FIBER PLAN</h4>
      <p class="pl-help">Drag a port dot onto a fiber to put a signal on it. Drag a location, a device or a fiber anywhere, so the plan sits like the places on a map. Click a fiber to see it here, double-click it for its actions.</p>
      ${row('LOCATIONS', m.locs.length)}${row('FIBERS', m.fibers.length)}${row('SIGNALS', (project.channels || []).length)}${row('STRANDS IN USE', usedStrands)}
      ${row('ISSUES', issues, issues)}${m.unpatched ? row('NOT PATCHED YET', m.unpatched, true) : ''}${m.unplaced ? row('SIGNALS WITH NO FIBER', m.unplaced, true) : ''}
      ${issues ? '<button type="button" class="act-btn danger" data-pl="issues">SEE THE ISSUES</button>' : ''}${focus}</aside>`;
}

const locNameOf = (project, id) => ((project.locations || []).find(l => l.id === id) || {}).name || '?';
export function renderPlan(root, ctx) {
    const { project, result } = ctx;
    const prev = root.querySelector('.pl-scroll');
    if (forceScroll) { scrollAt = forceScroll; forceScroll = null; }
    else if (prev) scrollAt = { x: prev.scrollLeft, y: prev.scrollTop };
    const pos = loadPos(project);
    if (multiFor !== (project.id || project.name)) { multi.clear(); multiFor = project.id || project.name; }
    const m = planModel(project, result, pos, openFibers);

    // what is lit while something is picked: its signals' wires and ends
    let litCh = null;
    if (sel) {
        litCh = new Set();
        if (sel.kind === 'fiber') {
            m.ports.filter(p => p.cable && p.cable.id === sel.id).forEach(p => litCh.add(p.ch.id));
            m.barrels.filter(b => b.row.cable.id === sel.id || b.row.cable2.id === sel.id).forEach(b => { litCh.add(b.row.ch.id); litCh.add(b.row.other.id); });
        }
        else { const n = m.nodes.find(x => x.key === sel.id); if (n) n.ports.forEach(p => litCh.add(p.ch.id)); }
    }
    else if (findText.trim()) {                       // the search: every signal with the text in its name, port, label or tag
        const q = findText.trim().toLowerCase();
        litCh = new Set();
        const hit = ch => [ch.name, ch.aPort, ch.bPort, ch.patchIn, ch.patchOut, ch.tag].some(v => v && String(v).toLowerCase().includes(q));
        for (const ch of project.channels || []) if (hit(ch)) litCh.add(ch.id);
        // a signal through a barrel lights up all the way: each leg joined to a lit one
        for (let more = true; more;) {
            more = false;
            for (const ch of project.channels || []) for (const j of [ch.aJoin, ch.bJoin]) {
                if (j && litCh.has(ch.id) !== litCh.has(j)) { litCh.add(ch.id); litCh.add(j); more = true; }
            }
        }
    }
    const lit = id => !litCh || litCh.has(id);
    const used = new Map();
    for (const p of m.ports) for (const s of p.strands) used.set(`${p.cable.id}|${p.ce}|${s}`, p);
    for (const b of m.barrels) {
        const r = b.row, asg = result.assignments;
        used.set(`${r.cable.id}|${cableEndOf(asg[r.ch.id], r.le)}|${r.strand}`, { ch: r.ch });
        used.set(`${r.cable2.id}|${cableEndOf(asg[r.other.id], r.ole)}|${r.strand2}`, { ch: r.other });
    }
    const barrels = m.barrels.map(b => `<div class="pl-barrel${lit(b.row.ch.id) || lit(b.row.other.id) ? '' : ' dim'}${ms(b.key)}" data-barrel="${esc(b.key)}" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px" title="Drag to move · ${esc(b.row.n)} · ${esc(b.row.type)}">
        <i class="bd ${b.d1.side}" style="margin-top:${b.d1.dy - 4.5}px"></i><i class="bd ${b.d2.side}" style="margin-top:${b.d2.dy - 4.5}px"></i>${(() => { const L = b.flip ? [b.row.strand2, b.row.cable2] : [b.row.strand, b.row.cable], R = b.flip ? [b.row.strand, b.row.cable] : [b.row.strand2, b.row.cable2]; return `<span class="bl">${esc(strandName(L[0], L[1]))}</span><em>BARREL</em><span class="br">${esc(strandName(R[0], R[1]))}</span>`; })()}</div>`).join('');

    const zones = m.locs.map(l => `<div class="pl-zone${ms(zoneKey(l.id))}" data-zone="${esc(l.id)}" style="left:${l.x}px;top:${l.y}px;width:${l.w}px;height:${l.h}px">
        <div class="pl-zhead" title="Drag to move this location">${esc(l.name)}</div><button type="button" class="pl-zadd" data-plzadd="${esc(l.id)}" title="Add signals at ${esc(l.name)}">+ SIGNALS</button><i class="pl-zsize" title="Drag to resize"></i></div>`).join('');
    const nodes = m.nodes.map(n => `<div class="pl-node${sel && sel.kind === 'node' && sel.id === n.key ? ' sel' : ''}${ms(n.key)}" data-node="${esc(n.key)}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px">
        <div class="pl-head" title="Drag to move · double-click to edit the device">${esc(n.name)}</div>
        ${n.ports.map(p => `<div data-prow="${esc(p.id)}" class="pl-row${endPatched(p.ch, p.le) ? ' on-done' : ''}${lit(p.ch.id) ? '' : ' dim'}" style="height:${p.rows * ROW_H - 3}px"><span class="pl-lab">${esc(p.label)}</span>${p.ch.tag ? `<b class="pl-gs">${esc(p.ch.tag)}</b>` : ''}<button type="button" class="pl-sg${patchSignal(p.ch, p.le) ? ' has' : ''}${sgPick.includes(p.id) ? ' pick' : ''}" title="Type the signal here, the same one the paperwork shows. Shift-click the in and the out end to name both at once: Robo &gt; or Robo &lt; sets which way it flows">${patchSignal(p.ch, p.le) ? esc(patchSignal(p.ch, p.le)) : '+'}</button><i class="pl-sig">${esc(channelTypeOf(p.ch.type).short)}</i></div>`).join('')}
        ${n.ports.flatMap(p => Array.from({ length: p.rows }, (_, i) => [p, i])).map(([p, i]) => `<b class="pl-port ${p.side}${p.strands.length ? ' on' : ''}${endPatched(p.ch, p.le) ? ' done' : ''}${lit(p.ch.id) ? '' : ' dim'}" data-port="${esc(p.id)}" style="top:${p.y + i * ROW_H - n.y - 7}px" title="${esc(p.ch.name || '')} — drag onto a fiber"></b>`).join('')}
    </div>`).join('');

    const fibers = m.fibers.map(f => {
        const c = f.cable, len = lengthText(c);
        const a = (m.locs.find(l => l.id === c.fromLoc) || {}).name, b = (m.locs.find(l => l.id === c.toLoc) || {}).name;
        const dots = ['a', 'b'].map(e => f.shown.map((s, k) => {
            const u = used.get(`${c.id}|${e}|${s}`), bad = (c.bad || []).map(Number).includes(s);
            const cls = bad ? 'bad' : u ? 'used' : 'free';
            const dim = u && !lit(u.ch.id) ? ' dim' : '';
            return `<i class="pl-fd ${e} ${cls}${dim}" data-cable="${esc(c.id)}" data-end="${e}" data-s="${s}" style="top:${F_PAD + k * F_ROW + F_ROW / 2 - 6}px;--c:${strandSwatch(s, c).base}" title="${esc(strandName(s, c))}${u ? ` · ${esc(u.ch.name || '')}` : bad ? ' · bad' : ' · free'}"></i><span class="pl-fn ${e}${dim}" style="top:${F_PAD + k * F_ROW + F_ROW / 2 - 7}px">${s}</span>`;
        }).join('')).join('');
        const dimF = litCh && (sel ? sel.kind === 'fiber' && sel.id !== c.id : !m.ports.some(p => p.cable && p.cable.id === c.id && litCh.has(p.ch.id))) ? ' dim' : '';
        return `<div class="pl-fiber${sel && sel.kind === 'fiber' && sel.id === c.id ? ' sel' : ''}${dimF}${ms(fiberKey(c.id))}" data-fiber="${esc(c.id)}" style="left:${f.x}px;top:${f.y}px;width:${f.w}px;height:${f.h}px">
            <div class="pl-fbody" title="Drag to move · click to pick · double-click for fiber actions">
              <b>${esc(c.name || 'Fiber')}</b>
              <small>${esc(a || '?')}</small><span class="arr">⬍</span><small>${esc(b || '?')}</small>
              <u>${esc(cableTitle(c))}</u><em class="${len ? '' : 'bad'}">${len ? esc(len) : 'no length'}</em><em>${esc(MODES[c.mode] || '')}</em>
            </div>${dots}
            ${f.spare > 0 || f.open ? `<button type="button" class="pl-spare" data-plspare="${esc(c.id)}" style="top:${f.h + 4}px">${f.open ? '▴ fewer' : `• ${f.spare} spare`}</button>` : ''}
        </div>`;
    }).join('');

    const wires = m.wires.map(w => {
        const k = Math.max(36, Math.min(170, Math.abs(w.x2 - w.x1) * 0.5));
        const d = `M${w.x1} ${w.y1} C${w.x1 + (w.side === 'r' ? k : -k)} ${w.y1}, ${w.x2 + (w.end === 'a' ? -k : k)} ${w.y2}, ${w.x2} ${w.y2}`;
        const id = w.chId;
        const st = litCh ? (lit(id) ? ' hot' : ' dim') : '';
        // a signal named with > or < shows which way it runs: an arrow halfway along each of its wires
        let arrow = '';
        const fc = w.port && w.port.ch;
        if (fc && fc.flowShow && (fc.flow === 'a2b' || fc.flow === 'b2a')) {
            const c1x = w.x1 + (w.side === 'r' ? k : -k), c2x = w.x2 + (w.end === 'a' ? -k : k);
            const mx = (w.x1 + 3 * c1x + 3 * c2x + w.x2) / 8, my = (w.y1 + 3 * w.y1 + 3 * w.y2 + w.y2) / 8;
            let ang = Math.atan2(w.y2 - w.y1, (c2x + w.x2 - w.x1 - c1x)) * 180 / Math.PI;     // the curve's heading at its middle
            if (inputEnd(fc) !== w.port.le) ang += 180;                                    // into the port, not out of it
            arrow = `<path class="pl-flow${litCh ? (lit(id) ? ' hot' : ' dim') : ''}" d="M-9 -7 L9 0 L-9 7 Z" fill="${w.color}" transform="translate(${mx.toFixed(1)} ${my.toFixed(1)}) rotate(${ang.toFixed(1)})"/>`;
        }
        return `<path class="pl-halo ${w.tone}${st}" d="${d}"/><path class="pl-hit" d="${d}" data-wire="${esc(id)}"/><path class="pl-wire${litCh ? (lit(id) ? ' hot' : ' dim') : ''}" d="${d}" stroke="${w.color}"/>${arrow}`;
    }).join('');
    const empty = !m.locs.length ? '<div class="pl-empty">Start with LOCATIONS: the places your fiber runs between. Then add a fiber and a signal, and they appear here.</div>'
        : !m.fibers.length ? '<div class="pl-empty">No fibers yet. Add one from the left (TAC 4 / 8 / 12 / 24).</div>' : '';

    root.innerHTML = `<div class="pl-screen${fold.includes('l') ? ' fold-l' : ''}${fold.includes('r') ? ' fold-r' : ''}">${leftPanel()}
        <div class="pl-stage"><button type="button" class="pl-fold l noprint" data-fold="l" title="${fold.includes('l') ? 'Show' : 'Hide'} the left panel">${fold.includes('l') ? '»' : '«'}</button><button type="button" class="pl-fold r noprint" data-fold="r" title="${fold.includes('r') ? 'Show' : 'Hide'} the right panel">${fold.includes('r') ? '«' : '»'}</button><div class="pl-scroll"><div class="pl-sizer" style="width:${Math.ceil(m.width * zoom)}px;height:${Math.ceil(m.height * zoom)}px"><div class="pl-canvas ${look()}" style="width:${m.width}px;height:${m.height}px;transform:scale(${zoom});transform-origin:0 0">${zones}
          <svg class="pl-svg" width="${m.width}" height="${m.height}"><g>${wires}</g><path id="pl-drag" class="pl-dragline" d=""/></svg>
          ${fibers}${barrels}${nodes}${empty}</div></div></div>
          ${routing ? `<div class="pl-routebar noprint"><b>Routing ${esc(routing.label)}</b> from ${esc(locNameOf(project, routing.from))}${routing.via.map(id => { const c = (project.cables || []).find(x => x.id === id); return ` → ${esc(c ? c.name || 'fiber' : 'fiber')}`; }).join('')}${routing.via.length ? ` → <b>${esc(locNameOf(project, routing.at))}</b>` : ''}<span>Click a fiber for each hop, then the port or location it goes to. With no hops, the shortest route is found. Esc cancels.</span></div>` : ''}
          <div class="pl-zoom noprint"><button type="button" data-z="out" title="Zoom out (Ctrl/⌘ + scroll)">−</button><span>${Math.round(zoom * 100)}%</span><button type="button" data-z="in" title="Zoom in">+</button><button type="button" data-z="fit" title="Fit the whole graph in the window">FIT</button><button type="button" data-z="one" title="Back to 100%">1:1</button></div>
          ${multi.size > 1 ? `<div class="pl-align noprint"><span>${multi.size} picked</span>${[['left', '⇤', 'Align left edges'], ['center', '⇹', 'Align centers'], ['right', '⇥', 'Align right edges'], ['top', '⤒', 'Align tops'], ['middle', '⌖', 'Align middles'], ['bottom', '⤓', 'Align bottoms'], ['dh', '↔', 'Distribute evenly across (3 or more)'], ['dv', '↕', 'Distribute evenly down (3 or more)'], ['clear', '✕', 'Clear the picks (Esc)']].map(([k, g, t]) => `<button type="button" data-al="${k}" title="${t}">${g}</button>`).join('')}</div>` : ''}</div>${rightPanel(m, ctx)}</div>`;
    const sc = root.querySelector('.pl-scroll');
    sc.scrollLeft = scrollAt.x; sc.scrollTop = scrollAt.y;
    wire(root, ctx, m, pos);
}

function wire(root, ctx, m, pos) {
    const { project, hooks } = ctx;
    const canvas = root.querySelector('.pl-canvas');
    const dragPath = root.querySelector('#pl-drag');
    const rel = e => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom }; };
    const sc = root.querySelector('.pl-scroll');
    // zoom about a point of the window (the middle, or under the pointer)
    const zoomTo = (nz, cx, cy) => {
        const r = sc.getBoundingClientRect();
        const ax = cx == null ? r.left + r.width / 2 : cx, ay = cy == null ? r.top + r.height / 2 : cy;
        const px = (sc.scrollLeft + ax - r.left) / zoom, py = (sc.scrollTop + ay - r.top) / zoom;
        setZoom(nz);
        forceScroll = { x: Math.max(0, px * zoom - (ax - r.left)), y: Math.max(0, py * zoom - (ay - r.top)) };
        hooks.redraw();
    };
    root.querySelector('.pl-zoom').addEventListener('click', e => {
        const b = e.target.closest('[data-z]'); if (!b) return;
        if (b.dataset.z === 'in') zoomTo(zoom * 1.25);
        else if (b.dataset.z === 'out') zoomTo(zoom / 1.25);
        else if (b.dataset.z === 'one') zoomTo(1);
        else zoomTo(Math.min(sc.clientWidth / m.width, sc.clientHeight / m.height) * 0.97);
    });
    // hold Space and drag to pan the view
    sc.addEventListener('pointerdown', e => {
        if (!spaceDown || e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        const sx = e.clientX, sy = e.clientY, ox = sc.scrollLeft, oy = sc.scrollTop;
        sc.classList.add('panning');
        const mv = ev => { sc.scrollLeft = ox - (ev.clientX - sx); sc.scrollTop = oy - (ev.clientY - sy); };
        const up = () => { sc.classList.remove('panning'); window.removeEventListener('pointermove', mv); };
        window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up, { once: true });
    }, true);
    sc.addEventListener('wheel', e => {
        if (!(e.ctrlKey || e.metaKey)) return;                 // a trackpad pinch arrives as ctrl + wheel
        e.preventDefault();
        zoomTo(zoom * Math.exp(-e.deltaY * 0.012), e.clientX, e.clientY);
    }, { passive: false });
    const portById = new Map(m.ports.map(p => [p.id, p]));
    const nodeByKey = new Map(m.nodes.map(n => [n.key, n]));
    const fiberById = new Map(m.fibers.map(f => [f.cable.id, f]));
    const zoneById = new Map(m.locs.map(z => [z.id, z]));
    const locName = id => (m.locs.find(l => l.id === id) || {}).name || '?';
    let drag = null;
    const elOf = i => canvas.querySelector(i.kind === 'zone' ? `[data-zone="${CSS.escape(i.ref.id)}"]` : i.kind === 'node' ? `[data-node="${CSS.escape(i.ref.key)}"]` : i.kind === 'fiber' ? `[data-fiber="${CSS.escape(i.ref.cable.id)}"]` : `[data-barrel="${CSS.escape(i.ref.key)}"]`);
    const allItems = () => [
        ...m.locs.map(z => ({ key: zoneKey(z.id), kind: 'zone', ref: z })),
        ...m.nodes.map(n => ({ key: n.key, kind: 'node', ref: n })),
        ...m.fibers.map(f => ({ key: fiberKey(f.cable.id), kind: 'fiber', ref: f })),
        ...m.barrels.map(b => ({ key: b.key, kind: 'barrel', ref: b }))];
    // what moves on its own: a picked device rides along with its picked location
    const movers = () => { const all = allItems().filter(i => multi.has(i.key)); const zs = new Set(all.filter(i => i.kind === 'zone').map(i => i.ref.id)); return all.filter(i => i.kind === 'zone' || i.kind === 'fiber' || !zs.has(i.ref.loc)); };
    const kidsOf = z => [...m.nodes, ...m.barrels].filter(k => k.loc === z.id).map(k => ({ k, ox: k.x, oy: k.y }));
    const commit = list => {
        const zs = new Set(list.filter(i => i.kind === 'zone').map(i => i.ref.id));
        for (const i of list) if (i.kind === 'zone') { const z = i.ref; pos[i.key] = { ...(pos[i.key] || {}), x: Math.round(z.x), y: Math.round(z.y), w: Math.round(z.w) }; if (!z.auto) pos[i.key].h = Math.round(z.h); }
        for (const i of list) {
            if (i.kind === 'fiber') pos[i.key] = { x: Math.round(i.ref.x), y: Math.round(i.ref.y) };
            else if (i.kind !== 'zone' && !zs.has(i.ref.loc)) { const z = zoneById.get(i.ref.loc); pos[i.key] = { dx: Math.round(i.ref.x - z.x), dy: Math.round(i.ref.y - z.y) }; }
        }
        savePos(project, pos); hooks.moved();
    };
    const align = how => {
        const L = movers(); if (L.length < 2) return;
        const R = i => i.ref;
        const minX = Math.min(...L.map(i => R(i).x)), maxX = Math.max(...L.map(i => R(i).x + R(i).w));
        const minY = Math.min(...L.map(i => R(i).y)), maxY = Math.max(...L.map(i => R(i).y + R(i).h));
        const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
        if (how === 'left') L.forEach(i => { R(i).x = minX; });
        else if (how === 'center') L.forEach(i => { R(i).x = cx - R(i).w / 2; });
        else if (how === 'right') L.forEach(i => { R(i).x = maxX - R(i).w; });
        else if (how === 'top') L.forEach(i => { R(i).y = minY; });
        else if (how === 'middle') L.forEach(i => { R(i).y = cy - R(i).h / 2; });
        else if (how === 'bottom') L.forEach(i => { R(i).y = maxY - R(i).h; });
        else if (how === 'dh' || how === 'dv') {
            if (L.length < 3) return hooks.toast('Pick three or more to distribute them.');
            const h = how === 'dh', ax = h ? 'x' : 'y', sz = h ? 'w' : 'h';
            const o = [...L].sort((p, q) => R(p)[ax] - R(q)[ax]);
            const lo = h ? minX : minY, hi = h ? maxX : maxY;
            const gap = (hi - lo - o.reduce((t, i) => t + R(i)[sz], 0)) / (o.length - 1);
            let at = lo; for (const i of o) { R(i)[ax] = at; at += R(i)[sz] + gap; }
        }
        for (const i of L) R(i).x = Math.max(0, R(i).x), R(i).y = Math.max(0, R(i).y);
        commit(L);
    };
    escHook = () => { if (routing) { routing = null; hooks.redraw(); return; } if (multi.size) { multi.clear(); hooks.redraw(); } };
    const bar = root.querySelector('.pl-align');
    if (bar) bar.addEventListener('click', e => { const b = e.target.closest('[data-al]'); if (!b) return; if (b.dataset.al === 'clear') return escHook(); align(b.dataset.al); });

    root.querySelectorAll('[data-fold]').forEach(b => b.addEventListener('click', () => {
        const k = b.dataset.fold;
        fold = fold.includes(k) ? fold.replace(k, '') : `${fold}${k}`;
        try { localStorage.setItem('ofp.plan.fold', fold); } catch { /* private window */ }
        hooks.redraw();
    }));
    const findBox = root.querySelector('.pl-find');
    // the graph is drawn again once typing pauses, not for every letter
    findBox.addEventListener('input', () => {
        findText = findBox.value; sel = null;
        clearTimeout(findTimer);
        findTimer = setTimeout(() => {
            const cur = document.querySelector('.pl-find'); if (!cur) return;
            const at = cur.selectionStart; hooks.redraw();
            const nb = document.querySelector('.pl-find'); if (nb) { nb.focus(); nb.setSelectionRange(at, at); }
        }, 140);
    });
    findBox.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Escape') { findBox.value = ''; findBox.dispatchEvent(new Event('input')); findBox.blur(); } });
    root.querySelector('.pl-left').addEventListener('click', e => {
        const b = e.target.closest('[data-pl]'); if (!b) return;
        ({ tac: () => hooks.addFiber(+b.dataset.n), signal: () => hooks.addAtLoc(), locations: () => hooks.locations(), fibers: () => hooks.fibers(),
           info: () => hooks.showInfo(), undo: () => hooks.undo(), redo: () => hooks.redo(),
           look: () => { setLook(look() === 'paper' ? 'dark' : 'paper'); hooks.redraw(); },
           tidy: () => { if (!confirm('Put the locations back in a row and forget where devices and fibers were dragged? The show itself does not change.')) return; savePos(project, {}); hooks.moved(); } })[b.dataset.pl]();
    });
    root.querySelector('.pl-right').addEventListener('click', e => {
        const b = e.target.closest('[data-pl]'); if (!b) return;
        if (b.dataset.pl === 'issues') hooks.issues();
        if (b.dataset.pl === 'fiber-menu') { const r = b.getBoundingClientRect(); hooks.fiber(b.dataset.id, r.left, r.top); }
    });

    const ownerOf = dot => m.ports.find(p => p.cable && p.cable.id === dot.dataset.cable && p.ce === dot.dataset.end && p.strands.includes(+dot.dataset.s));
    const down = e => {
        if (e.button !== 0) return;
        const portEl = e.target.closest('.pl-port'), dotEl = e.target.closest('.pl-fd'), headEl = e.target.closest('.pl-head'), fibEl = e.target.closest('.pl-fbody');
        const zheadEl = e.target.closest('.pl-zhead'), zsizeEl = e.target.closest('.pl-zsize'), barEl = e.target.closest('.pl-barrel');
        const at = el => { const r = el.getBoundingClientRect(); return rel({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }); };
        const base = { moved: false, sx: e.clientX, sy: e.clientY };
        const pk = headEl ? headEl.parentElement.dataset.node : fibEl ? fiberKey(fibEl.parentElement.dataset.fiber) : barEl ? barEl.dataset.barrel : zheadEl ? zoneKey(zheadEl.parentElement.dataset.zone) : null;
        if (pk && multi.size > 1 && multi.has(pk) && !portEl && !dotEl) {
            const list = movers();
            drag = { ...base, kind: 'group', list, orig: list.map(i => ({ i, ox: i.ref.x, oy: i.ref.y, kids: i.kind === 'zone' ? kidsOf(i.ref) : [] })) };
        }
        else if (portEl) drag = { ...base, kind: 'port', p: portById.get(portEl.dataset.port), from: at(portEl) };
        else if (dotEl) drag = { ...base, kind: 'dot', el: dotEl, cable: dotEl.dataset.cable, end: dotEl.dataset.end, s: +dotEl.dataset.s, from: at(dotEl), p: ownerOf(dotEl) };
        else if (headEl) { const n = nodeByKey.get(headEl.parentElement.dataset.node); drag = { ...base, kind: 'node', n, ox: n.x, oy: n.y }; }
        else if (barEl) { const b = m.barrels.find(x => x.key === barEl.dataset.barrel); drag = { ...base, kind: 'barrel', b, ox: b.x, oy: b.y }; }
        else if (fibEl) { const f = fiberById.get(fibEl.parentElement.dataset.fiber); drag = { ...base, kind: 'fiber', f, ox: f.x, oy: f.y }; }
        else if (zheadEl || zsizeEl) {
            const z = zoneById.get((zheadEl || zsizeEl).parentElement.dataset.zone);
            drag = { ...base, kind: zheadEl ? 'zone' : 'zsize', z, ox: z.x, oy: z.y, ow: z.w, oh: z.h, kids: m.nodes.filter(n => n.loc === z.id).map(n => ({ n, ox: n.x, oy: n.y })), bkids: m.barrels.filter(b => b.loc === z.id).map(b => ({ b, ox: b.x, oy: b.y })) };
        }
        else if (!e.target.closest('.pl-node, .pl-fiber, .pl-barrel, .pl-zhead, .pl-zsize, .pl-hit, .pl-spare, .pl-zadd')) drag = { ...base, kind: 'marq', from: rel(e), add: e.shiftKey };
        else return;
        e.preventDefault();
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up, { once: true });
    };
    // Latching: a box being dragged snaps to the edges and centres of the
    // boxes near it, edge to edge or lined up, within a few pixels on screen.
    // Hold Alt to place it freely. A guide line shows what it latched to.
    const guides = [0, 1].map(i => { const g = document.createElement('div'); g.className = `pl-guide ${i ? 'h' : 'v'}`; canvas.appendChild(g); return g; });
    const hideGuides = () => guides.forEach(g => { g.style.display = 'none'; });
    const latch = (it, others, e) => {
        hideGuides();
        if (e.altKey) return;
        // a fiber's spare / fewer button hangs below its box: the latch counts it as the box's bottom
        const tall = q => q.h + (q.cable && (q.spare > 0 || q.open) ? 36 : 0);
        const T = 10 / zoom, w = it.w, h = tall(it);
        let bx = null, by = null;
        for (const o of others) {
            if (!o || o === it || !(o.w > 0)) continue;
            const near = !(it.x > o.x + o.w + 4 * T || it.x + w < o.x - 4 * T || it.y > o.y + tall(o) + 4 * T || it.y + h < o.y - 4 * T);
            if (!near) continue;
            for (const [x, g] of [[o.x, o.x], [o.x + o.w - w, o.x + o.w], [o.x + o.w, o.x + o.w], [o.x - w, o.x], [o.x + (o.w - w) / 2, o.x + o.w / 2]]) {
                const dd = Math.abs(it.x - x); if (dd < T && (!bx || dd < bx.d)) bx = { d: dd, x, g, o };
            }
            for (const [y, g] of [[o.y, o.y], [o.y + tall(o) - h, o.y + tall(o)], [o.y + tall(o), o.y + tall(o)], [o.y - h, o.y], [o.y + (tall(o) - h) / 2, o.y + tall(o) / 2]]) {
                const dd = Math.abs(it.y - y); if (dd < T && (!by || dd < by.d)) by = { d: dd, y, g, o };
            }
        }
        if (bx) { it.x = Math.max(0, bx.x); const t = Math.min(it.y, bx.o.y), b = Math.max(it.y + h, bx.o.y + tall(bx.o)); Object.assign(guides[0].style, { display: 'block', left: `${bx.g}px`, top: `${t}px`, height: `${b - t}px` }); }
        if (by) { it.y = Math.max(0, by.y); const l = Math.min(it.x, by.o.x), r = Math.max(it.x + w, by.o.x + by.o.w); Object.assign(guides[1].style, { display: 'block', top: `${by.g}px`, left: `${l}px`, width: `${r - l}px` }); }
    };
    const boxesBut = (skip, zones) => zones ? m.locs.filter(z => z !== skip)
        : [...m.nodes, ...m.fibers, ...m.barrels].filter(q => q !== skip);

    const move = e => {
        if (!drag) return;
        if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
        drag.moved = true;
        if (drag.kind === 'zone' || drag.kind === 'zsize') {
            const dx = (e.clientX - drag.sx) / zoom, dy = (e.clientY - drag.sy) / zoom, z = drag.z;
            const el = canvas.querySelector(`[data-zone="${CSS.escape(z.id)}"]`);
            canvas.classList.add('pl-moving');
            if (drag.kind === 'zsize') {
                z.w = Math.max(ZONE_MIN_W, z.minW || 0, drag.ow + dx); z.h = Math.max(ZONE_MIN_H, z.minH || 0, drag.oh + dy);
                el.style.width = `${z.w}px`; el.style.height = `${z.h}px`;
                return;
            }
            z.x = Math.max(0, drag.ox + dx); z.y = Math.max(0, drag.oy + dy);
            latch(z, boxesBut(z, true), e);
            el.style.left = `${z.x}px`; el.style.top = `${z.y}px`;
            for (const k of drag.kids) {                         // its devices go with it
                k.n.x = k.ox + (z.x - drag.ox); k.n.y = k.oy + (z.y - drag.oy);
                const ne = canvas.querySelector(`[data-node="${CSS.escape(k.n.key)}"]`);
                ne.style.left = `${k.n.x}px`; ne.style.top = `${k.n.y}px`;
            }
            for (const k of drag.bkids) {
                k.b.x = k.ox + (z.x - drag.ox); k.b.y = k.oy + (z.y - drag.oy);
                const be = canvas.querySelector(`[data-barrel="${CSS.escape(k.b.key)}"]`);
                be.style.left = `${k.b.x}px`; be.style.top = `${k.b.y}px`;
            }
            return;
        }
        if (drag.kind === 'marq') {
            const a = drag.from, b = rel(e);
            if (!drag.box) { drag.box = document.createElement('div'); drag.box.className = 'pl-marq'; canvas.appendChild(drag.box); }
            drag.r = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
            Object.assign(drag.box.style, { left: `${drag.r.x}px`, top: `${drag.r.y}px`, width: `${drag.r.w}px`, height: `${drag.r.h}px` });
            return;
        }
        if (drag.kind === 'group') {
            canvas.classList.add('pl-moving');
            const dx = (e.clientX - drag.sx) / zoom, dy = (e.clientY - drag.sy) / zoom;
            for (const o of drag.orig) {
                const r = o.i.ref; r.x = Math.max(0, o.ox + dx); r.y = Math.max(0, o.oy + dy);
                const el = elOf(o.i); el.style.left = `${r.x}px`; el.style.top = `${r.y}px`;
                for (const k of o.kids) {
                    k.k.x = k.ox + (r.x - o.ox); k.k.y = k.oy + (r.y - o.oy);
                    const ke = canvas.querySelector(k.k.key && k.k.key.startsWith('bar:') ? `[data-barrel="${CSS.escape(k.k.key)}"]` : `[data-node="${CSS.escape(k.k.key)}"]`);
                    if (ke) { ke.style.left = `${k.k.x}px`; ke.style.top = `${k.k.y}px`; }
                }
            }
            return;
        }
        if (drag.kind === 'barrel') {
            canvas.classList.add('pl-moving');
            const b = drag.b;
            b.x = Math.max(0, drag.ox + (e.clientX - drag.sx) / zoom); b.y = Math.max(0, drag.oy + (e.clientY - drag.sy) / zoom);
            latch(b, boxesBut(b), e);
            const el = canvas.querySelector(`[data-barrel="${CSS.escape(b.key)}"]`);
            el.style.left = `${b.x}px`; el.style.top = `${b.y}px`;
            return;
        }
        if (drag.kind === 'node' || drag.kind === 'fiber') {
            canvas.classList.add('pl-moving');
            const it = drag.n || drag.f;
            it.x = Math.max(0, drag.ox + (e.clientX - drag.sx) / zoom); it.y = Math.max(0, drag.oy + (e.clientY - drag.sy) / zoom);
            latch(it, boxesBut(it), e);
            const el = drag.n ? canvas.querySelector(`[data-node="${CSS.escape(it.key)}"]`) : canvas.querySelector(`[data-fiber="${CSS.escape(it.cable.id)}"]`);
            el.style.left = `${it.x}px`; el.style.top = `${it.y}px`;
            return;
        }
        const t = rel(e);
        dragPath.setAttribute('d', `M${drag.from.x} ${drag.from.y} L${t.x} ${t.y}`);
        if (drag.kind === 'port' && drag.p.loose) {        // a port it can't go to turns red; one it can, green
            canvas.querySelectorAll('.pl-ok, .pl-no').forEach(x => x.classList.remove('pl-ok', 'pl-no'));
            const u = document.elementFromPoint(e.clientX, e.clientY), h = u && u.closest && u.closest('.pl-port');
            const q = h && portById.get(h.dataset.port);
            if (q && q !== drag.p) h.classList.add(q.loose && q.loc !== drag.p.loc && signalFits(drag.p.ch, q.ch) ? 'pl-ok' : 'pl-no');
        }
        canvas.classList.add('pl-dragging');
    };

    // end a click-by-click route; one that can't be made stays open to click another
    const finishRoute = target => { const r = routing; routing = null; if (!hooks.route(r.src, target, r.via)) routing = r; };

    // a port (device end) put on a fiber: onto a strand dot, or anywhere on the fiber
    const put = (p, cableId, end, s) => {
        const c = project.cables.find(x => x.id === cableId); if (!c) return;
        const ends = end ? [end] : ['a', 'b'].filter(x => (x === 'a' ? c.fromLoc : c.toLoc) === p.loc);
        const e = ends.find(x => (x === 'a' ? c.fromLoc : c.toLoc) === p.loc);
        if (!e) return hooks.toast(`${c.name || 'That fiber'} runs ${locName(c.fromLoc)} ⇄ ${locName(c.toLoc)}; ${p.label} is at ${locName(p.loc)}. Put it on a fiber that reaches ${locName(p.loc)}.`);
        let start = s;
        if (start == null) {
            const n = p.ch.strands || 1;
            const taken = new Set((c.bad || []).map(Number));
            Object.entries(hooks.usage(c.id)).forEach(([k, v]) => { if (v !== p.ch.id) taken.add(+k); });
            const pick = pickStrands(c.strands, n, taken);
            if (!pick || pick.split) return hooks.toast(`${c.name || 'That fiber'} has no ${n} free strand${n > 1 ? 's' : ''} side by side left.`);
            start = pick.strands[0];
        } else if ((p.ch.strands || 1) === 2 && s % 2 === 0 && s > 1) start = s - 1;
        hooks.move(p.ch.id, cableId, start);
    };

    const up = e => {
        hideGuides();
        window.removeEventListener('pointermove', move);
        const d = drag; drag = null;
        canvas.classList.remove('pl-dragging', 'pl-moving'); dragPath.setAttribute('d', '');
        if (!d) return;
        if (d.kind === 'marq') {
            if (d.box) d.box.remove();
            if (!d.moved && routing) {               // clicked inside a location: route to its next free port that fits
                const z = e.target.closest && e.target.closest('.pl-zone');
                if (z) { return finishRoute({ loc: z.dataset.zone }); }
                return;
            }
            if (!d.moved) { if (multi.size) { multi.clear(); hooks.redraw(); } return; }
            const r = d.r, hit = i => { const q = i.ref; return i.kind === 'zone' ? q.x >= r.x && q.y >= r.y && q.x + q.w <= r.x + r.w && q.y + q.h <= r.y + r.h : !(q.x > r.x + r.w || q.x + q.w < r.x || q.y > r.y + r.h || q.y + q.h < r.y); };
            if (!d.add) multi.clear();
            allItems().filter(hit).forEach(i => multi.add(i.key));
            hooks.redraw();
            return;
        }
        if (d.kind === 'group') {
            if (d.moved) commit(d.list); else { multi.clear(); hooks.redraw(); }
            return;
        }
        if (d.kind === 'zone' || d.kind === 'zsize') {
            if (d.moved) {
                const z = d.z, o = { x: Math.round(z.x), y: Math.round(z.y), w: Math.round(z.w) };
                if (d.kind === 'zsize' || !z.auto) o.h = Math.round(z.h);
                pos[zoneKey(z.id)] = o; savePos(project, pos); hooks.moved();
            }
            return;
        }
        if (d.kind === 'barrel') {
            if (d.moved) { const z = zoneById.get(d.b.loc); pos[d.b.key] = { dx: Math.round(d.b.x - z.x), dy: Math.round(d.b.y - z.y) }; savePos(project, pos); hooks.moved(); }
            return;
        }
        if (d.kind === 'node' || d.kind === 'fiber') {
            const it = d.n || d.f, key = d.n ? d.n.key : fiberKey(d.f.cable.id);
            if (d.moved) {
                if (d.n) { const z = zoneById.get(d.n.loc); pos[key] = { dx: Math.round(it.x - z.x), dy: Math.round(it.y - z.y) }; }
                else pos[key] = { x: Math.round(it.x), y: Math.round(it.y) };
                savePos(project, pos); hooks.moved();
            }
            else if (routing && d.f) {                 // a hop: this fiber, from where the route has got to
                const c = d.f.cable, q = c.fromLoc === routing.at ? c.toLoc : c.toLoc === routing.at ? c.fromLoc : null;
                if (!q) return hooks.toast(`${c.name || 'That fiber'} doesn't start at ${hooks.locName(routing.at)}. Click a fiber from there.`);
                routing.via.push(c.id); routing.at = q; hooks.redraw();
            }
            else if (routing && d.n) { return finishRoute({ loc: d.n.loc }); }
            else { sel = { kind: d.n ? 'node' : 'fiber', id: d.n ? d.n.key : d.f.cable.id }; hooks.redraw(); }
            return;
        }
        const under = document.elementFromPoint(e.clientX, e.clientY);
        const hitDot = under && under.closest && under.closest('.pl-fd'), hitPort = under && under.closest && under.closest('.pl-port');
        const hitFiber = under && under.closest && under.closest('.pl-fiber');
        if (!d.moved) {                       // a click
            if (d.kind === 'port' && routing && d.p.ch.id !== routing.src) { return finishRoute({ chId: d.p.ch.id }); }
            if (d.kind === 'port' && !d.p.cable) { routing = { src: d.p.ch.id, at: d.p.loc, from: d.p.loc, label: d.p.label, via: [] }; return hooks.redraw(); }
            if (d.kind === 'port') return hooks.strands(d.p.ch.id, e.clientX, e.clientY, d.p.cable.id);
            if (d.p) return hooks.strands(d.p.ch.id, e.clientX, e.clientY, d.cable);
            return;                           // a plain click on a free strand does nothing: drag it out to add a signal
        }
        const p = d.p;                                    // the device end that is being moved
        if (hitDot && p) return put(p, hitDot.dataset.cable, hitDot.dataset.end, +hitDot.dataset.s);
        if (hitFiber && p) return put(p, hitFiber.dataset.fiber, null, null);
        if (d.kind === 'dot' && hitPort) return put(portById.get(hitPort.dataset.port), d.cable, d.end, d.s);
        if (d.kind === 'port' && p.loose) {
            const q = hitPort && portById.get(hitPort.dataset.port);
            if (q) return q === p ? undefined : hooks.route(p.ch.id, { chId: q.ch.id });
            const z = under && under.closest && (under.closest('.pl-node') || under.closest('.pl-zone'));
            const loc = z && (z.dataset.zone || (nodeByKey.get(z.dataset.node) || {}).loc);
            if (loc) return hooks.route(p.ch.id, { loc });
        }
        if (d.kind === 'dot' && !p && !hitDot) return hooks.addSignal({ cableId: d.cable });
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('dblclick', e => {
        const lab = e.target.closest('.pl-lab');
        if (lab) {                                   // double-click a port's name to rename it
            const row = lab.closest('[data-prow]'), [chId, le] = row.dataset.prow.split('|');
            const inp = document.createElement('input');
            inp.className = 'pl-lab-in'; inp.value = lab.textContent; inp.size = Math.max(4, lab.textContent.length + 1);
            lab.replaceWith(inp); inp.focus(); inp.select();
            let done = false;
            const finish = ok => { if (done) return; done = true; if (ok && inp.value.trim() !== lab.textContent) hooks.setPort(chId, le, inp.value.trim()); else hooks.redraw(); };
            inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); });
            inp.addEventListener('blur', () => finish(true));
            inp.addEventListener('pointerdown', ev => ev.stopPropagation());
            return;
        }
        const h = e.target.closest('.pl-head');
        if (h) { const n = nodeByKey.get(h.parentElement.dataset.node); if (n && n.ports[0]) hooks.device(n.ports[0].ch.id); return; }
        const f = e.target.closest('.pl-fbody');
        if (f) hooks.fiber(f.parentElement.dataset.fiber, e.clientX, e.clientY);
    });
    canvas.addEventListener('click', e => {
        const za = e.target.closest('[data-plzadd]');
        if (za) { e.stopPropagation(); return hooks.addAtLoc(za.dataset.plzadd); }
        const sg = e.target.closest('.pl-sg');
        if (sg && e.shiftKey) {                      // shift-click the in end and the out end, then type both at once
            const id = sg.closest('[data-prow]').dataset.prow;
            sgPick = sgPick.includes(id) ? sgPick.filter(x => x !== id) : [...sgPick, id].slice(-2);
            canvas.querySelectorAll('.pl-sg.pick').forEach(x => x.classList.remove('pick'));
            sgPick.forEach(x => { const b = canvas.querySelector(`[data-prow="${CSS.escape(x)}"] .pl-sg`); if (b) b.classList.add('pick'); });
            if (sgPick.length < 2) return hooks.toast('Now shift-click the other end');
            const picks = sgPick.slice(); sgPick = [];
            const inp = document.createElement('input');
            inp.className = 'pl-sg-in'; inp.placeholder = 'Robo >  or  Robo <'; inp.size = 16;
            sg.replaceWith(inp); inp.focus();
            let done = false;
            const finish = ok => {
                if (done) return; done = true;
                const v = inp.value.trim();
                if (!ok || !v) return hooks.redraw();
                const mm = v.match(/^(.*?)\s*([<>])$/);
                hooks.signalPair(picks, (mm ? mm[1] : v).trim(), mm ? mm[2] : '');
            };
            inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); });
            inp.addEventListener('blur', () => finish(true));
            inp.addEventListener('pointerdown', ev => ev.stopPropagation());
            return;
        }
        if (sg) {                                    // the green + : type what feeds this port or where it goes
            sgPick = [];
            const row = sg.closest('[data-prow]'), [chId, le] = row.dataset.prow.split('|');
            const was = sg.classList.contains('has') ? sg.textContent : '';
            const inp = document.createElement('input');
            inp.className = 'pl-sg-in'; inp.value = was; inp.placeholder = 'Signal, e.g. SW DA 23'; inp.size = Math.max(10, was.length + 2);
            sg.replaceWith(inp); inp.focus(); inp.select();
            let done = false;
            const finish = ok => { if (done) return; done = true; if (ok && inp.value.trim() !== was) hooks.setSignal(chId, le, inp.value.trim()); else hooks.redraw(); };
            inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); });
            inp.addEventListener('blur', () => finish(true));
            inp.addEventListener('pointerdown', ev => ev.stopPropagation());
            return;
        }
        const sp = e.target.closest('[data-plspare]');
        if (sp) { e.stopPropagation(); const id = sp.dataset.plspare; openFibers.has(id) ? openFibers.delete(id) : openFibers.add(id); return hooks.redraw(); }
        const w = e.target.closest('[data-wire]');
        if (w) return hooks.strands(w.dataset.wire, e.clientX, e.clientY);
        if (!e.target.closest('.pl-node, .pl-fiber, .pl-fd, .pl-port') && sel) { sel = null; hooks.redraw(); }
    });
}
