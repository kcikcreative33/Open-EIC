// The paper sheets, drawn as the LED Raster Designer binder draws its fiber
// pages: a landscape sheet with a title block across the top, the FIBER
// diagram (one row per link, the pair flipped at the far end), then FIBER
// (CONT.) with a strand map per cable and the fiber cable pull list.
import {
    strandName, swatchHTML, strandsAtEnd, strandRole, cableTitle,
    connectorText, lengthText, MODES, channelTypeOf, linkEndAtCableEnd, esc, converterText, patchSignal, endPatched,
} from './shared.js';

export function lookup(project) {
    const byId = list => Object.fromEntries((list || []).map(x => [x.id, x]));
    return {
        loc: byId(project.locations), cable: byId(project.cables),
        link: byId(project.channels),
        chOn: (project.channels || []).reduce((m, ch) => ((m[ch.cableId] = m[ch.cableId] || []).push(ch), m), {}),
    };
}

const up = s => esc(String(s || '').toUpperCase());

// ---- the sheet and its title block ---------------------------------------
// The title block runs across the top of the sheet; the drawing has the
// whole width below it.
function titleBlock(project, title, number) {
    const people = [['Designer', project.designer], ['Project Manager', project.projectManager],
        ['Drafter', project.drafter], ['Engineer', project.engineer]].filter(([, v]) => v);
    const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    return `<header class="tb">
        <div class="tb-co">${project.company ? `<span>PROPERTY OF</span><b>${up(project.company)}</b>` : '<b>OPEN EIC</b>'}
          ${project.companyLine ? `<small>${esc(project.companyLine)}</small>` : ''}</div>
        <div class="tb-show"><b>${esc(project.name || 'Untitled show')}</b>${project.venue ? `<span>${up(project.venue)}</span>` : ''}${project.date ? `<span>${esc(project.date)}</span>` : ''}</div>
        ${people.length ? `<div class="tb-people">${people.map(([k, v]) => `<span><b>${k}:</b> ${esc(v)}</span>`).join('')}</div>` : ''}
        ${project.notes ? `<div class="tb-notes"><b>Notes:</b> <span>${esc(project.notes)}</span></div>` : ''}
        <div class="tb-title">${up(title)}</div>
        <div class="tb-num"><span>Sheet</span><b>${esc(number)}</b><em>${esc(today)}</em></div>
    </header>`;
}

function sheet(project, title, number, body) {
    return `<section class="sheet">${titleBlock(project, title, number)}<div class="sheet-main">${body}
        <div class="rev">${esc(project.revision ? `rev ${project.revision}` : "")}</div></div></section>`;
}

function callout(n, title, caption) {
    return `<div class="callout"><span class="ring">${n}</span><div><b>${up(title)}</b><p>${esc(caption)}</p></div></div>`;
}

// ---- diagram ---------------------------------------------------------------
function nameBox(row, end, side) {
    const ch = row.link;
    const name = (end === 'a' ? ch.aName : ch.bName) || '';
    return `<div class="box ${side}" data-box="${esc(ch.id)}" data-end="${end}" title="Click to change this device"><b>${esc(name || ch.name || '—')}</b></div>`;
}

// Near end in strand order; the far end with each duplex pair flipped, as
// the pair crosses over (1 Blue, 2 Orange  ->  2 Orange, 1 Blue).
function strandBox(link, asg, cable, end, far) {
    let order = [...asg.strands];
    if (far && (link.flow || 'duplex') === 'duplex') {
        order = [];
        for (let i = 0; i < asg.strands.length; i += 2) order.push(...asg.strands.slice(i, i + 2).reverse());
    }
    return `<div class="strands">${order.map(s =>
        `<div class="st">${swatchHTML(s, cable)}${esc(strandName(s, cable))}${endPatched(link, end) ? '<b class="ok" title="Patched at this end">✓</b>' : ''}</div>`).join('')}</div>`;
}

// One sheet per pair of locations; left is the pair's first-made location.
// Rows run in fiber order, then strand order, as the patch sheet reads.
function sections(project, result) {
    const L = lookup(project);
    const locOrder = (project.locations || []).map(l => l.id);
    const cableOrder = (project.cables || []).map(c => c.id);
    const pairs = new Map();
    for (const link of project.channels || []) {
        const asg = result.assignments[link.id];
        if (!asg) continue;
        const c = L.cable[asg.cableId];
        const la = c.fromLoc, lb = c.toLoc;
        const [left, right] = locOrder.indexOf(la) <= locOrder.indexOf(lb) ? [la, lb] : [lb, la];
        const key = `${left}|${right}`;
        if (!pairs.has(key)) pairs.set(key, { left, right, rows: [] });
        const leftEnd = la === left ? 'a' : 'b';
        const rightEnd = leftEnd === 'a' ? 'b' : 'a';
        const nameAt = end => ((end === 'a' ? link.aName : link.bName) || '').trim().toLowerCase() || `#${link.id}`;
        pairs.get(key).rows.push({ link, asg, leftEnd, rightEnd, ld: nameAt(leftEnd), rd: nameAt(rightEnd), cab: asg.cableId });
    }
    const out = [...pairs.values()].sort((x, y) =>
        locOrder.indexOf(x.left) - locOrder.indexOf(y.left) || locOrder.indexOf(x.right) - locOrder.indexOf(y.right));
    for (const sec of out) {
        sec.rows.sort((x, y) => cableOrder.indexOf(x.asg.cableId) - cableOrder.indexOf(y.asg.cableId)
            || Math.min(...x.asg.strands) - Math.min(...y.asg.strands));
    }
    // Breakouts: short fibers (12 strands or fewer) fanning out from one
    // device to several places share a sheet, the device on the left.
    const merged = breakouts(out);
    out.length = 0; out.push(...merged);
    // A sheet holds 24 strands at most, one TAC 24's worth: a bigger fiber
    // goes on over more sheets, 1-24, 25-48..., and small fibers between the
    // same two places share a sheet while they fit.
    const PER = 24;
    const pages = [];
    for (const sec of out) {
        const blocks = [];
        for (const r of sec.rows) {
            const key = `${r.asg.cableId}|${Math.floor((Math.min(...r.asg.strands) - 1) / PER)}`;
            const last = blocks[blocks.length - 1];
            if (last && last.key === key) last.rows.push(r);
            else blocks.push({ key, rows: [r], cab: r.asg.cableId, from: Math.floor((Math.min(...r.asg.strands) - 1) / PER) * PER + 1 });
        }
        const size = b => b.rows.reduce((n, r) => n + r.asg.strands.length, 0);
        const groups = [];
        for (const b of blocks) {
            const g = groups[groups.length - 1];
            if (g && g.n + size(b) <= PER && g.blocks.every(x => x.cab !== b.cab)) { g.blocks.push(b); g.n += size(b); }
            else groups.push({ blocks: [b], n: size(b) });
        }
        groups.forEach((g, i) => {
            const one = g.blocks.length === 1 && L.cable[g.blocks[0].cab] && L.cable[g.blocks[0].cab].strands > PER;
            const b0 = g.blocks[0];
            pages.push({ ...sec, rows: g.blocks.flatMap(b => b.rows),
                part: one ? `strands ${b0.from}–${Math.min(b0.from + PER - 1, L.cable[b0.cab].strands)}` : groups.length > 1 ? `${i + 1} of ${groups.length}` : '' });
        });
    }
    return pages;
}

const SHORT = 12, PER_SHEET = 24;
const strandsOf = sec => sec.rows.reduce((n, r) => n + r.asg.strands.length, 0);
function breakouts(secs) {
    const hubsOf = sec => {
        if (strandsOf(sec) > SHORT) return [];
        const one = k => { const v = new Set(sec.rows.map(r => r[k])); return v.size === 1 ? [...v][0] : null; };
        return [one('ld') && { side: 'l', key: `${sec.left}|${one('ld')}` }, one('rd') && { side: 'r', key: `${sec.right}|${one('rd')}` }].filter(Boolean);
    };
    const count = new Map();
    for (const sec of secs) for (const h of hubsOf(sec)) count.set(h.key, (count.get(h.key) || 0) + 1);
    const out = [], open = new Map();
    for (const sec of secs) {
        const hub = hubsOf(sec).filter(h => count.get(h.key) > 1).sort((x, y) => count.get(y.key) - count.get(x.key))[0];
        if (!hub) { out.push(sec); continue; }
        // put the shared device on the left
        const s2 = hub.side === 'l' ? sec : { left: sec.right, right: sec.left,
            rows: sec.rows.map(r => ({ ...r, leftEnd: r.rightEnd, rightEnd: r.leftEnd, ld: r.rd, rd: r.ld })) };
        let g = open.get(hub.key);
        if (!g || strandsOf(g) + strandsOf(s2) > PER_SHEET) {
            g = { left: s2.left, right: s2.right, rights: [], rows: [], breakout: true };
            open.set(hub.key, g); out.push(g);
        }
        g.rows.push(...s2.rows);
        if (!g.rights.includes(s2.right)) g.rights.push(s2.right);
    }
    for (const g of out) if (g.breakout && g.rights.length < 2) delete g.breakout;
    return out;
}

const hasConv = (sec, side) => sec.rows.some(r => {
    const end = side === 'left' ? r.leftEnd : r.rightEnd;
    return end === 'a' ? r.link.aConv : r.link.bConv;
});

// Columns: device | port | at the left | cable | at the right | port | device,
// a device box spanning all of its rows.
export function renderDiagram(project, result) {
    const L = lookup(project);
    let html = '';
    let n = 0;
    for (const sec of sections(project, result)) {
        n++;
        const ln = (L.loc[sec.left] || {}).name || '?';
        const rn = sec.breakout ? 'far end' : (L.loc[sec.right] || {}).name || '?';
        const rWhere = sec.breakout ? sec.rights.map(id => (L.loc[id] || {}).name || '?').join(', ') : rn;
        const spans = key => {
            const out = []; let start = 0;
            sec.rows.forEach((r, i) => {
                if (i + 1 === sec.rows.length || sec.rows[i + 1][key] !== r[key]) { out.push([start, i - start + 1, r[key]]); start = i + 1; }
            });
            return out;
        };
        const row0 = 2;
        let cells = '';
        for (const [start, k] of spans('ld')) cells += `<div class="dg-dev" style="grid-column:1;grid-row:${row0 + start} / span ${k}">${nameBox(sec.rows[start], sec.rows[start].leftEnd, 'l')}</div>`;
        // one cable bubble per fiber, its channels fanning in from both sides
        // (drawFans draws the lines once the sheet is on screen)
        for (const [start, k, cid] of spans('cab')) {
            const c = L.cable[cid];
            const pill = [c.name || cableTitle(c), cableTitle(c), lengthText(c), MODES[c.mode]].filter(Boolean).join(' · ');
            const split = sec.rows.slice(start, start + k).some(r => r.asg.split);
            const all = (L.chOn[cid] || []);
            const ends = all.length * 2, done = all.reduce((n, x) => n + endPatched(x, 'a') + endPatched(x, 'b'), 0);
            const tally = done ? (done === ends ? '✓ all patched' : `${done}/${ends} ends patched`) : '';
            cells += `<div class="dg-cell cab fan" data-sec="${n}" data-start="${start}" data-count="${k}" style="grid-column:5;grid-row:${row0 + start} / span ${k}">
                <svg class="fan-lines" aria-hidden="true"></svg><span class="pill${split ? ' warn' : ''}" data-pill="${esc(cid)}" title="Click to change this fiber">${esc(pill)}${tally ? `<b class="tally${done === ends ? ' all' : ''}">${esc(tally)}</b>` : ''}</span></div>`;
        }
        for (const [start, k] of spans('rd')) cells += `<div class="dg-dev" style="grid-column:9;grid-row:${row0 + start} / span ${k}">${nameBox(sec.rows[start], sec.rows[start].rightEnd, 'r')}</div>`;
        sec.rows.forEach(({ link, asg, leftEnd, rightEnd }, i) => {
            const c = L.cable[asg.cableId];
            const r = row0 + i;
            const port = end => esc((end === 'a' ? link.aPort : link.bPort) || link.name || '')
                + (patchSignal(link, end) ? ` <b class="sig">${esc(patchSignal(link, end))}</b>` : '');
            const d = `data-ch="${esc(link.id)}" draggable="true" title="${esc([link.name, channelTypeOf(link.type).short, 'drag onto another channel to swap'].filter(Boolean).join(' · '))}"`;
            const conv = (end, col) => {
                const t = converterText(link, c, end);
                return `<div class="dg-cell ch${t ? ' ext' : ''}" ${d} style="grid-column:${col};grid-row:${r}">${t ? `<span class="conv">${esc(t)}</span>` : ''}</div>`;
            };
            cells += `
                <div class="dg-cell ch${endPatched(link, leftEnd) ? ' pt' : ''}" ${d} style="grid-column:2;grid-row:${r}"><span class="port">${port(leftEnd)}</span></div>
                ${conv(leftEnd, 3)}
                <div class="dg-cell ch${endPatched(link, leftEnd) ? ' pt' : ''}" ${d} data-sec="${n}" data-side="l" data-row="${i}" style="grid-column:4;grid-row:${r}">${strandBox(link, asg, c, leftEnd, false)}</div>
                <div class="dg-cell ch${endPatched(link, rightEnd) ? ' pt' : ''}" ${d} data-sec="${n}" data-side="r" data-row="${i}" style="grid-column:6;grid-row:${r}">${strandBox(link, asg, c, rightEnd, true)}</div>
                ${conv(rightEnd, 7)}
                <div class="dg-cell ch${endPatched(link, rightEnd) ? ' pt' : ''}" ${d} style="grid-column:8;grid-row:${r}"><span class="port">${port(rightEnd)}</span></div>`;
        });
        const body = `<div class="dg">
              <div class="dg-h">${up(ln)}</div><div class="dg-h">Port</div><div class="dg-h">${hasConv(sec, 'left') ? 'Converter' : ''}</div><div class="dg-h">At the ${up(ln)}</div><div class="dg-h">Cable</div>
              <div class="dg-h">At the ${up(rn)}</div><div class="dg-h">${hasConv(sec, 'right') ? 'Converter' : ''}</div><div class="dg-h">Port</div><div class="dg-h">${sec.breakout ? 'DEVICE' : up(rn)}</div>
              ${cells}
            </div>
            ${callout(n, `Fiber · ${ln} to ${rWhere}${sec.breakout ? ' · breakouts' : ''}${sec.part ? ` · ${sec.part}` : ''}`, sec.breakout
                ? `Short fibers fanning out from one device, one bubble per fiber. One row per channel.`
                : 'One row per channel. Dashed: a converter at the fiber end. A duplex pair flips between its ends.')}`;
        html += sheet(project, 'Fiber', `${project.sheetPrefix || ''}${n}`, body);
    }

    const unassigned = (project.channels || []).filter(l => !result.assignments[l.id]);
    if (unassigned.length) {
        const rows = unassigned.map(l => {
            const pr = result.problems.find(p => p.linkId === l.id);
            const c = L.cable[l.cableId];
            return `<tr class="click" data-pick="${esc(l.id)}" title="Click to put it on a fiber"><td><b>${esc(l.name || 'Channel')}</b></td><td>${esc(channelTypeOf(l.type).short)}</td><td>${esc(c ? c.name : '—')}</td><td>${esc(pr ? pr.msg : '')}</td></tr>`;
        }).join('');
        html += `<section class="sheet loose"><div class="sheet-main"><h2 class="sheet-h">NOT ASSIGNED</h2>
            <table class="map"><tr><th>Channel</th><th>Type</th><th>Fiber</th><th>Why</th></tr>${rows}</table>
            <p class="caption">These channels are left off the drawing until they have strands. They do not print.</p></div></section>`;
    }
    if (!html) {
        html = sheet(project, 'Fiber', '1', `<p class="caption">Nothing to draw yet. Add locations, the fiber cables between them, then a channel for each signal on a fiber. Strands are assigned automatically.</p>`);
    }
    return html;
}

// ---- strand maps + pull list --------------------------------------------------
export function cableHeading(c) {
    return ['Strand map', c.name || cableTitle(c), cableTitle(c), connectorText(c), MODES[c.mode], lengthText(c)]
        .filter(Boolean).join(' · ');
}

// `editable` lists every strand and makes each one toggle bad.
export function renderStrandMap(project, result, { editable = false } = {}) {
    const L = lookup(project);
    const cables = project.cables || [];
    if (!cables.length) return sheet(project, 'Fiber (cont.)', `${project.sheetPrefix || ''}2`, '<p class="caption">No fiber cables yet.</p>');

    // A page holds one fiber, 24 strands at most: a bigger fiber goes on
    // over as many pages as it needs. Each page's type is sized so its rows
    // fit inside the border.
    const pages = []; // [{ blocks: [{ html, rows }] }]
    const PER_PAGE = 24;
    for (const c of cables) {
        const an = (L.loc[c.fromLoc] || {}).name || '?', bn = (L.loc[c.toLoc] || {}).name || '?';
        const bad = new Set((c.bad || []).map(Number));
        const usage = result.usage[c.id] || {};
        const attrs = s => {
            if (!editable) return bad.has(s) ? ' class="bad"' : '';
            const ch = usage[s];
            return ` class="click${bad.has(s) ? ' bad' : ''}" data-cable="${esc(c.id)}" data-strand="${s}"`
                + (ch ? ` data-ch="${esc(ch)}" draggable="true"` : '')
                + ` title="Click to mark strand ${s} ${bad.has(s) ? 'good' : 'bad'}${ch ? '. Drag onto another channel to swap, or onto a spare strand to move' : '. Drop a channel here to move it'}"`;
        };
        const sn = s => `${swatchHTML(s, c)} ${esc(strandName(s, c))}`;
        const chunks = Math.max(1, Math.ceil(c.strands / PER_PAGE));
        for (let k = 0; k < chunks; k++) {
            const lo = k * PER_PAGE + 1, hi = Math.min(c.strands, lo + PER_PAGE - 1);
            // runs of strands: used ones grouped under the device at the A
            // end, spare ones collapsed into "3 Green to 6 White · spare (4)"
            const groups = [];
            for (let s = lo; s <= hi; s++) {
                const linkId = usage[s];
                let key = bad.has(s) ? 'bad' : 'spare', dev = null;
                if (linkId) {
                    const asg = result.assignments[linkId];
                    const link = L.link[linkId];
                    const endA = linkEndAtCableEnd(asg, 'a');
                    dev = (endA === 'a' ? link.aName : link.bName) || '';
                    key = `dev:${dev}`;
                }
                const last = groups[groups.length - 1];
                if (last && last.key === key && (key !== 'spare' || last.strands[last.strands.length - 1] === s - 1)) last.strands.push(s);
                else groups.push({ key, dev, strands: [s] });
            }
            let rows = '';
            let rowCount = 1;
            // a device's heading shows once, even when a bad or spare strand
            // sits inside its block
            let shownDev = null;
            for (const g of groups) {
                if (g.key === 'spare' && !editable) {
                    rowCount += 1;
                    const a = g.strands[0], b = g.strands[g.strands.length - 1];
                    rows += `<tr class="spare"><td colspan="4">${a === b ? esc(strandName(a, c)) : `${esc(strandName(a, c))} to ${esc(strandName(b, c))}`} · spare (${g.strands.length})</td></tr>`;
                    continue;
                }
                const head = g.dev && g.dev !== shownDev;
                if (g.dev) shownDev = g.dev;
                rowCount += g.strands.length + (head ? 1 : 0);
                if (g.key === 'spare' || g.key === 'bad') {
                    rows += g.strands.map(s => `<tr${attrs(s)}><td class="sn">${sn(s)}${bad.has(s) ? '<span class="tag">BAD</span>' : ''}</td>
                        <td colspan="2">${bad.has(s) ? 'Bad · do not use' : 'spare'}</td><td class="sn">${sn(s)}</td></tr>`).join('');
                    continue;
                }
                if (head) rows += `<tr class="grp"><td colspan="4">${esc(g.dev)}</td></tr>`;
                rows += g.strands.map(s => {
                    const linkId = usage[s], link = L.link[linkId], asg = result.assignments[linkId];
                    const i = asg.strands.indexOf(s);
                    const endA = linkEndAtCableEnd(asg, 'a'), endB = endA === 'a' ? 'b' : 'a';
                    const portA = endA === 'a' ? link.aPort : link.bPort;
                    const portB = endB === 'a' ? link.aPort : link.bPort;
                    const devB = { name: (endB === 'a' ? link.aName : link.bName) || '' };
                    const roleA = strandRole(link, i, endA), roleB = strandRole(link, i, endB);
                    const two = (link.strands || 1) > 1 || link.flow !== 'a2b';
                    const okA = endPatched(link, endA), okB = endPatched(link, endB);
                    const tick = '<b class="ok" title="Patched at this end">✓</b>';
                    return `<tr${attrs(s)}><td class="sn${okA ? ' pt' : ''}">${okA ? tick : ''}${sn(s)}${two ? `<em>${esc(roleA)}</em>` : ''}</td>
                        <td>${esc(portA || link.name || '')}${patchSignal(link, endA) ? ` <b class="sig">${esc(patchSignal(link, endA))}</b>` : ''}${converterText(link, c, endA) ? ` <small class="cv">via ${esc(converterText(link, c, endA))}</small>` : ''}</td>
                        <td>${esc([portB, devB.name ? `on ${devB.name}` : ''].filter(Boolean).join(' ') || link.name || '')}${patchSignal(link, endB) ? ` <b class="sig">${esc(patchSignal(link, endB))}</b>` : ''}${converterText(link, c, endB) ? ` <small class="cv">via ${esc(converterText(link, c, endB))}</small>` : ''}</td>
                        <td class="sn${okB ? ' pt' : ''}">${okB ? tick : ''}${sn(s)}${two ? `<em>${esc(roleB)}</em>` : ''}</td></tr>`;
                }).join('');
            }
            const part = chunks > 1 ? ` · STRANDS ${lo}–${hi}` : '';
            pages.push({ blocks: [{ rows: rowCount + 2, html: `<h3 class="map-h">${up(cableHeading(c))}${part}</h3>
                <table class="map"><tr><th>At the ${up(an)}</th><th>Port</th><th>${up(bn)}</th><th>At the ${up(bn)}</th></tr>${rows}</table>` }] });
        }
    }

    // pull list: the same gear and length counted, labels listed
    const pulls = new Map();
    for (const c of cables) {
        const gear = [cableTitle(c), connectorText(c), MODES[c.mode]].filter(Boolean).join(' · ');
        const key = `${gear}|${lengthText(c)}`;
        if (!pulls.has(key)) pulls.set(key, { gear, len: lengthText(c), labels: [] });
        pulls.get(key).labels.push(c.name || cableTitle(c));
    }
    let pull = `<h3 class="map-h">FIBER CABLES · PULL LIST</h3>
        <table class="map pull"><tr><th>Gear</th><th>Length</th><th>Qty</th><th>Label</th></tr>
        ${[...pulls.values()].sort((a, b) => a.gear.localeCompare(b.gear, undefined, { numeric: true }))
            .map(p => `<tr><td>${esc(p.gear)}</td><td>${esc(p.len)}</td><td>${p.labels.length}</td><td>${esc(p.labels.join(', '))}</td></tr>`).join('')}</table>`;

    const convs = new Map();
    for (const ch of project.channels || []) {
        const c = L.cable[ch.cableId];
        if (!c) continue;
        for (const end of ['a', 'b']) {
            const t = converterText(ch, c, end);
            if (!t) continue;
            const g = convs.get(t) || { n: 0, labels: [] };
            g.n += 1; g.labels.push(ch.name || '');
            convs.set(t, g);
        }
    }
    if (convs.size) {
        const rows = [...convs.entries()].map(([t, g]) => `<tr><td>Converter · ${esc(t)}</td><td></td><td>${g.n}</td><td>${esc(g.labels.filter(Boolean).join(', '))}</td></tr>`).join('');
        pull = pull.slice(0, pull.lastIndexOf('</table>')) + rows + '</table>';
    }
    // The pull list shares the last page when there is room, or takes its own.
    const pullRows = pulls.size + convs.size + 3;
    const last = pages[pages.length - 1];
    const fill = pg => pg.blocks.reduce((n, x) => n + x.rows, 0);
    if (last && fill(last) + pullRows <= 30) last.blocks.push({ html: pull, rows: pullRows });
    else pages.push({ blocks: [{ html: pull, rows: pullRows }] });
    const first = Math.max(1, sections(project, result).length) + 1;
    // About 25 rows at 1.3cqw fill the drawing area; more rows, smaller type.
    return pages.map((pg, i) => {
        const fs = Math.min(1.3, 33 / Math.max(1, fill(pg)));
        const note = editable && i === 0 ? `<p class="caption noprint" style="margin:0 0 .6cqw">Every strand is listed so you can click one to mark it bad or good. Printed, spare runs collapse to one line.</p>` : '';
        return sheet(project, 'Fiber (cont.)', `${project.sheetPrefix || ''}${first + i}`,
            `${note}<div class="map-page" style="--fs:${fs.toFixed(3)}cqw">${pg.blocks.map(x => x.html).join('')}</div>`);
    }).join('');
}

// The fan: from each channel's strand box, a line runs into the fiber's one
// cable bubble, and out of it to the strand box at the far end. Drawn after
// the sheet is laid out, and again whenever it changes size.
export function drawFans(root) {
    const NS = 'http://www.w3.org/2000/svg';
    // a diagram wider or taller than its sheet shrinks to fit, so no text is cut off
    // Sizes are kept in cqw (hundredths of the sheet's width) so the same
    // fit holds when the sheet is printed at a different size.
    for (const dg of root.querySelectorAll('.dg')) {
        dg.style.width = ''; dg.style.transform = ''; dg.style.marginBottom = ''; dg.style.marginLeft = '';
        const sheet = dg.closest('.sheet');
        // 1cqw is a hundredth of the sheet's content box (inside its padding)
        const sc = sheet && getComputedStyle(sheet);
        const unit = sheet ? (sheet.clientWidth - parseFloat(sc.paddingLeft) - parseFloat(sc.paddingRight)) / 100 : 0;
        if (!unit) continue;
        const main = dg.parentElement, ps = getComputedStyle(main);
        const room = main.clientWidth - parseFloat(ps.paddingLeft) - parseFloat(ps.paddingRight);
        // the height a sheet has for the diagram: the page, less the title
        // block, the margins and what sits under the diagram (its callout)
        const tb = sheet.querySelector('.tb');
        const below = [...main.children].filter(x => x !== dg && x.classList.contains('callout'))
            .reduce((n, x) => n + x.offsetHeight + parseFloat(getComputedStyle(x).marginTop), 0);
        const roomH = sheet.clientWidth * 8.5 / 11 - parseFloat(sc.paddingTop) - parseFloat(sc.paddingBottom)
            - (tb ? tb.offsetHeight : 0) - parseFloat(ps.paddingTop) - parseFloat(ps.paddingBottom) - below;
        dg.style.width = 'max-content';
        // tracks can run past the grid's own box, so take the wider of the two
        const natural = Math.max(dg.getBoundingClientRect().width, dg.scrollWidth);
        const tall = dg.offsetHeight;
        const k = Math.min(1, room / natural, roomH > 0 ? roomH / tall : 1);
        if (k >= 0.995) { dg.style.width = ''; continue; }
        dg.style.width = `${natural / unit}cqw`;
        dg.style.transform = `scale(${k})`;
        dg.style.marginBottom = `${-dg.offsetHeight * (1 - k) / unit}cqw`;
        // shrunk to fit the height, it sits in the middle of the sheet
        if (room - natural * k > 2) dg.style.marginLeft = `${(room - natural * k) / 2 / unit}cqw`;
    }
    for (const cell of root.querySelectorAll('.dg-cell.fan')) {
        const svg = cell.querySelector('svg.fan-lines'), pill = cell.querySelector('.pill');
        const dg = cell.closest('.dg');
        if (!svg || !pill || !dg) continue;
        const box = cell.getBoundingClientRect(), pb = pill.getBoundingClientRect();
        if (!box.width) continue;
        const sec = cell.dataset.sec, start = +cell.dataset.start, count = +cell.dataset.count;
        const py = pb.top + pb.height / 2 - box.top;
        const pl = pb.left - box.left, pr = pb.right - box.left, w = box.width;
        // in the cell's own box, stretched with it, so a print layout keeps it
        svg.setAttribute('viewBox', `0 0 ${w} ${box.height}`);
        svg.setAttribute('preserveAspectRatio', 'none');
        svg.replaceChildren();
        for (let i = start; i < start + count; i++) {
            for (const side of ['l', 'r']) {
                const st = dg.querySelector(`.dg-cell[data-sec="${sec}"][data-side="${side}"][data-row="${i}"]`);
                if (!st) continue;
                const r = st.getBoundingClientRect();
                const y = r.top + r.height / 2 - box.top;
                const path = document.createElementNS(NS, 'path');
                const [x0, x1] = side === 'l' ? [0, pl] : [w, pr];
                const mid = (x0 + x1) / 2;
                path.setAttribute('d', `M${x0},${y} C${mid},${y} ${mid},${py} ${x1},${py}`);
                svg.appendChild(path);
            }
        }
    }
}
