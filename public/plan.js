// Open EIC - PLAN mode: the show drawn as a node graph.
//
//   ZONES    one column per location, left to right in the Locations order;
//   NODES    every device that a channel plugs into, standing in the zone of
//            the location it is at, a dot for each port it uses;
//   FIBERS   one bar per fiber along the bottom, from its A location to its B
//            location, a small square for every strand at each end (filled in
//            the strand's colour when a channel holds it);
//   WIRES    port dot -> the strand it rides, in the strand's colour.
//
// It owns no data. It reads the show's locations / cables / channels and every
// edit goes through the same functions the sheets use (hooks from app.js), so
// the diagram, strand map, patch mode and phone view stay in step.
// Dragging a port dot onto a strand square (or a strand square onto a port dot)
// moves that channel onto that strand; dragging a free strand square onto empty
// canvas starts "Add signal" on that fiber; dragging a node moves it.
import { esc, strandSwatch, strandName, cableTitle, endLocation, cableEndOf, channelTypeOf, endPatched } from './shared.js';

export const ZONE_W = 330, NODE_W = 176, HEAD_H = 26, ROW_H = 22, NODE_GAP = 16;
export const TOP = 46, PAD = 16, SQ = 12, PER_ROW = 24, FIBER_GAP = 34;

const nodeKey = (loc, name) => `${loc}|${name}`;

// Everything the drawing needs, with no DOM: zones, device nodes and their
// port rows, fiber bars, and the wires between them. `pos` holds the nodes a
// person has dragged: { 'loc|name': {x, y} }.
export function planModel(project, result, pos) {
    pos = pos || {};
    const locs = (project.locations || []).map((l, i) => ({ id: l.id, name: l.name || '?', i, x: PAD + i * ZONE_W, w: ZONE_W }));
    const locOf = new Map(locs.map(l => [l.id, l]));
    const cables = project.cables || [];
    const cableOf = new Map(cables.map(c => [c.id, c]));
    const nodes = new Map();
    const ports = [];
    let unplaced = 0;
    for (const ch of project.channels || []) {
        const asg = result.assignments && result.assignments[ch.id];
        const c = cableOf.get(asg ? asg.cableId : ch.cableId);
        if (!c || !locOf.has(c.fromLoc) || !locOf.has(c.toLoc)) { unplaced++; continue; }
        const strands = asg ? asg.strands : (ch.assigned || []);
        for (const le of ['a', 'b']) {
            const loc = asg ? endLocation(project, result, ch, le) : (le === 'a' ? c.fromLoc : c.toLoc);
            if (!locOf.has(loc)) continue;
            const ce = asg ? cableEndOf(asg, le) : (le === 'a' ? 'a' : 'b');
            const name = String(ch[le + 'Name'] || '').trim() || '(unnamed)';
            const key = nodeKey(loc, name);
            if (!nodes.has(key)) nodes.set(key, { key, loc, name, ports: [], x: 0, y: 0, w: NODE_W, h: 0 });
            const farLoc = asg ? endLocation(project, result, ch, le === 'a' ? 'b' : 'a') : (le === 'a' ? c.toLoc : c.fromLoc);
            const side = (locOf.get(farLoc) || locOf.get(loc)).i >= locOf.get(loc).i ? 'r' : 'l';
            const p = { id: `${ch.id}|${le}`, ch, le, cable: c, ce, strands, loc, side, label: String(ch[le + 'Port'] || '').trim() || ch.name || 'port', node: key };
            nodes.get(key).ports.push(p);
            ports.push(p);
        }
    }
    // stack every zone's nodes, then apply what a person dragged
    const stack = new Map(locs.map(l => [l.id, TOP]));
    let bottom = TOP;
    for (const n of nodes.values()) {
        n.ports.sort((p, q) => Math.min(...(p.strands.length ? p.strands : [999])) - Math.min(...(q.strands.length ? q.strands : [999])) || p.label.localeCompare(q.label, undefined, { numeric: true }));
        n.h = HEAD_H + n.ports.length * ROW_H + 6;
        const z = locOf.get(n.loc);
        const sy = stack.get(n.loc);
        n.x = z.x + (z.w - n.w) / 2; n.y = sy;
        stack.set(n.loc, sy + n.h + NODE_GAP);
        const o = pos[n.key];
        if (o && Number.isFinite(o.x) && Number.isFinite(o.y)) { n.x = o.x; n.y = o.y; }
        n.ports.forEach((p, k) => { p.y = n.y + HEAD_H + k * ROW_H + ROW_H / 2; p.x = p.side === 'r' ? n.x + n.w : n.x; });
        bottom = Math.max(bottom, n.y + n.h);
    }
    // the fiber bars below the devices
    let y = bottom + 56;
    const bars = [];
    for (const c of cables) {
        const a = locOf.get(c.fromLoc), b = locOf.get(c.toLoc);
        if (!a || !b) continue;
        const rows = Math.max(1, Math.ceil(c.strands / PER_ROW));
        const w = Math.min(c.strands, PER_ROW) * (SQ + 2);
        const same = a === b;
        const ax = same ? a.x + 24 : a.x + a.w / 2 - w / 2;
        const bx = same ? a.x + a.w - 24 - w : b.x + b.w / 2 - w / 2;
        const h = rows * (SQ + 2) + 8;
        bars.push({ cable: c, y, h, rows, w, ends: { a: { x: ax, y: y + 20 }, b: { x: bx, y: y + 20 } } });
        y += h + 22 + FIBER_GAP / 2;
    }
    const width = PAD * 2 + Math.max(1, locs.length) * ZONE_W;
    const height = Math.max(y + 20, bottom + 80);
    const barOf = new Map(bars.map(b => [b.cable.id, b]));
    const sqXY = (cableId, end, s) => {
        const bar = barOf.get(cableId); if (!bar) return null;
        const k = s - 1, col = k % PER_ROW, row = Math.floor(k / PER_ROW);
        return { x: bar.ends[end].x + col * (SQ + 2) + SQ / 2, y: bar.ends[end].y + row * (SQ + 2) };
    };
    const wires = [];
    for (const p of ports) {
        const shown = p.strands.length > 12 ? p.strands.slice(0, 1) : p.strands;
        for (const s of shown) {
            const t = sqXY(p.cable.id, p.ce, s);
            if (t) wires.push({ port: p, strand: s, x1: p.x, y1: p.y, x2: t.x, y2: t.y, color: strandSwatch(s, p.cable).base });
        }
    }
    return { locs, nodes: [...nodes.values()], ports, bars, wires, width, height, unplaced, sqXY };
}

// ---- the DOM --------------------------------------------------------------
const posKey = project => `ofp.plan.pos:${project.id || project.name}`;
function loadPos(project) { try { return JSON.parse(localStorage.getItem(posKey(project)) || '{}') || {}; } catch { return {}; } }
function savePos(project, pos) { try { localStorage.setItem(posKey(project), JSON.stringify(pos)); } catch { /* private window */ } }

let sel = null;   // a channel id or a node key that is lit; everything else dims

export function renderPlan(root, ctx) {
    const { project, result, hooks } = ctx;
    const pos = loadPos(project);
    const m = planModel(project, result, pos);
    const lit = id => !sel || sel === id;
    const nodeLit = n => !sel || sel === n.key || n.ports.some(p => p.ch.id === sel);
    const used = new Map();
    for (const p of m.ports) for (const s of p.strands) used.set(`${p.cable.id}|${p.ce}|${s}`, p);

    const zones = m.locs.map(l => `<div class="pl-zone" style="left:${l.x}px;width:${l.w - 8}px;height:${m.height - 8}px"><span>${esc(l.name)}</span></div>`).join('');
    const nodes = m.nodes.map(n => `<div class="pl-node${nodeLit(n) ? '' : ' dim'}${sel === n.key ? ' sel' : ''}" data-node="${esc(n.key)}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px">
        <div class="pl-head" title="Drag to move; double-click to edit the device">${esc(n.name)}</div>
        ${n.ports.map(p => `<div class="pl-row${lit(p.ch.id) ? '' : ' dim'}" style="height:${ROW_H}px"><span class="pl-lab">${esc(p.label)}</span><i class="pl-sig">${esc(channelTypeOf(p.ch.type).short)}</i></div>`).join('')}
        ${n.ports.map(p => `<b class="pl-port ${p.side}${endPatched(p.ch, p.le) ? ' done' : ''}${lit(p.ch.id) ? '' : ' dim'}" data-port="${esc(p.id)}" style="top:${p.y - n.y - 5}px" title="${esc(p.ch.name || '')}: drag onto a strand to move it"></b>`).join('')}
    </div>`).join('');
    const bars = m.bars.map(b => {
        const c = b.cable;
        const end = e => {
            const o = b.ends[e];
            const sq = Array.from({ length: c.strands }, (_, i) => {
                const s = i + 1, u = used.get(`${c.id}|${e}|${s}`), bad = (c.bad || []).map(Number).includes(s);
                const col = strandSwatch(s, c).base, lx = `${i % PER_ROW * (SQ + 2)}px`, ty = `${Math.floor(i / PER_ROW) * (SQ + 2)}px`;
                const cls = bad ? 'bad' : u ? 'used' : 'free', dim = u && !lit(u.ch.id) ? ' dim' : '';
                return `<i class="pl-sq ${cls}${dim}" data-cable="${esc(c.id)}" data-end="${e}" data-s="${s}" style="left:${lx};top:${ty};--c:${col}" title="${esc(strandName(s, c))}${u ? ` · ${esc(u.ch.name || '')}` : bad ? ' · bad' : ' · free'}"></i>`;
            }).join('');
            return `<div class="pl-strip" style="left:${o.x}px;top:${o.y - b.y}px;width:${b.w}px;height:${b.rows * (SQ + 2)}px">${sq}</div>`;
        };
        const x1 = Math.min(b.ends.a.x, b.ends.b.x), x2 = Math.max(b.ends.a.x + b.w, b.ends.b.x + b.w);
        return `<div class="pl-bar" data-cable-bar="${esc(c.id)}" style="left:0;top:${b.y}px;width:${m.width}px;height:${b.h + 18}px">
            <div class="pl-bartube" style="left:${x1}px;width:${x2 - x1}px"></div>
            <button type="button" class="pl-barlab" data-cable-menu="${esc(c.id)}" style="left:${(x1 + x2) / 2}px" title="Click for what can be done to this fiber">${esc(c.name || '')} · ${esc(cableTitle(c))}</button>
            ${end('a')}${end('b')}</div>`;
    }).join('');
    const wires = m.wires.map(w => {
        const dx = Math.max(40, Math.abs(w.y2 - w.y1) * 0.35) * (w.port.side === 'r' ? 1 : -1);
        const d = `M${w.x1} ${w.y1} C${w.x1 + dx} ${w.y1}, ${w.x2} ${w.y2 - 70}, ${w.x2} ${w.y2}`;
        const id = w.port.ch.id;
        return `<path class="pl-hit" d="${d}" data-wire="${esc(id)}"/><path class="pl-wire${lit(id) ? '' : ' dim'}" d="${d}" stroke="${w.color}"/>`;
    }).join('');
    const empty = !m.locs.length ? '<div class="pl-empty">Add the places the show runs between (LOCATIONS), then fibers and signals. They appear here as nodes.</div>'
        : !m.nodes.length ? '<div class="pl-empty">No signals yet. Use ADD SIGNAL, or drag a free strand square down here to start one on that fiber.</div>' : '';
    root.innerHTML = `<div class="pl-wrap"><div class="pl-hint noprint">Drag a port dot onto a strand (or a strand onto a port dot) to patch it · drag a node to move it · click a wire for its strands, a fiber's name for fiber actions · double-click a node to edit it${m.unplaced ? ` · <b>${m.unplaced} channel${m.unplaced > 1 ? 's' : ''} not on a fiber yet (see Issues)</b>` : ''}</div>
        <div class="pl-canvas" style="width:${m.width}px;height:${m.height}px">${zones}${bars}
        <svg class="pl-svg" width="${m.width}" height="${m.height}"><g id="pl-wires">${wires}</g><path id="pl-drag" class="pl-dragline" d=""/></svg>
        ${nodes}${empty}</div></div>`;
    wire(root, ctx, m, pos);
}

function wire(root, ctx, m, pos) {
    const { project, hooks } = ctx;
    const canvas = root.querySelector('.pl-canvas');
    const dragPath = root.querySelector('#pl-drag');
    const rel = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const portById = new Map(m.ports.map(p => [p.id, p]));
    const nodeByKey = new Map(m.nodes.map(n => [n.key, n]));
    const locName = id => (m.locs.find(l => l.id === id) || {}).name || '?';
    let drag = null;

    const down = e => {
        if (e.button !== 0) return;
        const portEl = e.target.closest('.pl-port'), sqEl = e.target.closest('.pl-sq'), headEl = e.target.closest('.pl-head');
        if (portEl) { const p = portById.get(portEl.dataset.port); const r = portEl.getBoundingClientRect(); const o = rel({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }); drag = { kind: 'port', p, from: o, moved: false, sx: e.clientX, sy: e.clientY }; }
        else if (sqEl) { const r = sqEl.getBoundingClientRect(); const o = rel({ clientX: r.left + r.width / 2, clientY: r.top }); drag = { kind: 'strand', el: sqEl, cable: sqEl.dataset.cable, end: sqEl.dataset.end, s: +sqEl.dataset.s, from: o, moved: false, sx: e.clientX, sy: e.clientY }; }
        else if (headEl) { const n = nodeByKey.get(headEl.parentElement.dataset.node); drag = { kind: 'node', n, ox: n.x, oy: n.y, moved: false, sx: e.clientX, sy: e.clientY }; }
        else return;
        e.preventDefault();
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up, { once: true });
    };
    const move = e => {
        if (!drag) return;
        if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
        drag.moved = true;
        if (drag.kind === 'node') {
            drag.n.x = Math.max(0, drag.ox + e.clientX - drag.sx); drag.n.y = Math.max(0, drag.oy + e.clientY - drag.sy);
            const el = canvas.querySelector(`[data-node="${CSS.escape(drag.n.key)}"]`);
            el.style.left = `${drag.n.x}px`; el.style.top = `${drag.n.y}px`;
            return;
        }
        const t = rel(e);
        dragPath.setAttribute('d', `M${drag.from.x} ${drag.from.y} L${t.x} ${t.y}`);
        canvas.classList.add('pl-dragging');
    };
    const up = e => {
        window.removeEventListener('pointermove', move);
        const d = drag; drag = null;
        canvas.classList.remove('pl-dragging'); dragPath.setAttribute('d', '');
        if (!d) return;
        if (d.kind === 'node') {
            if (d.moved) { pos[d.n.key] = { x: Math.round(d.n.x), y: Math.round(d.n.y) }; savePos(project, pos); hooks.redraw(); }
            else { sel = sel === d.n.key ? null : d.n.key; hooks.redraw(); }
            return;
        }
        const under = document.elementFromPoint(e.clientX, e.clientY);
        const hitSq = under && under.closest && under.closest('.pl-sq'), hitPort = under && under.closest && under.closest('.pl-port');
        if (!d.moved) {                       // a click
            if (d.kind === 'port') return hooks.strands(d.p.ch.id, e.clientX, e.clientY, d.p.cable.id);
            const owner = m.ports.find(p => p.cable.id === d.cable && p.ce === d.end && p.strands.includes(d.s));
            if (owner) return hooks.strands(owner.ch.id, e.clientX, e.clientY, d.cable);
            return hooks.addSignal({ cableId: d.cable });
        }
        const put = (p, cableId, end, s) => {      // a port met a strand
            const bar = m.bars.find(b => b.cable.id === cableId);
            const atLoc = end === 'a' ? bar.cable.fromLoc : bar.cable.toLoc;
            if (atLoc !== p.loc) return hooks.toast(`That end of ${bar.cable.name || 'the fiber'} is at ${locName(atLoc)}; ${p.label} is at ${locName(p.loc)}. Use the end at ${locName(p.loc)}.`);
            hooks.move(p.ch.id, cableId, p.ch.strands === 2 && s % 2 === 0 && s > 1 ? s - 1 : s);
        };
        if (d.kind === 'port' && hitSq) return put(d.p, hitSq.dataset.cable, hitSq.dataset.end, +hitSq.dataset.s);
        if (d.kind === 'strand' && hitPort) return put(portById.get(hitPort.dataset.port), d.cable, d.end, d.s);
        if (d.kind === 'strand' && !hitSq) return hooks.addSignal({ cableId: d.cable });
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('dblclick', e => {
        const h = e.target.closest('.pl-head'); if (!h) return;
        const n = nodeByKey.get(h.parentElement.dataset.node);
        if (n && n.ports[0]) hooks.device(n.ports[0].ch.id);
    });
    canvas.addEventListener('click', e => {
        const lab = e.target.closest('[data-cable-menu]');
        if (lab) return hooks.fiber(lab.dataset.cableMenu, e.clientX, e.clientY);
        const w = e.target.closest('[data-wire]');
        if (w) return hooks.strands(w.dataset.wire, e.clientX, e.clientY);
        if (!e.target.closest('.pl-node, .pl-sq, .pl-port') && sel) { sel = null; hooks.redraw(); }
    });
}
