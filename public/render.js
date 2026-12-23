// The paper sheets, drawn as the LED Raster Designer binder draws its fiber
// pages: a landscape sheet with a title block across the top, the FIBER
// diagram (one row per link, the pair flipped at the far end), then FIBER
// (CONT.) with a strand map per cable and the fiber cable pull list.
import { flowOf, strandColorWords,
    strandName, swatchHTML, strandsAtEnd, strandRole, cableTitle, cableTypeLine,
    connectorText, lengthText, MODES, channelTypeOf, linkEndAtCableEnd, esc as escRaw, shedWord, converterText, patchSignal, endPatched,
    barrelNames, throughEnd, inputEnd, sheetOf, patchedBy,
} from './shared.js';
// Everything on paper goes through here, so a HUT always prints as a SHED.
const esc = s => escRaw(shedWord(s));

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
function titleBlock(project, title, number, kind = 'Fiber') {
    const people = [['Designer', project.designer], ['Project Manager', project.projectManager],
        ['Drafter', project.drafter], ['Engineer', project.engineer]].filter(([, v]) => v);
    const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    return `<header class="tb">
        <div class="tb-co">${project.company ? `<span>PROPERTY OF</span><b>${up(project.company)}</b>` : '<b>OPEN EIC</b>'}
          <em class="tb-sub">${up(kind)}</em>
          ${project.companyLine ? `<small>${esc(project.companyLine)}</small>` : ''}</div>
        <div class="tb-show"><b>${esc(project.name || 'Untitled show')}</b>${project.venue ? `<span>${up(project.venue)}</span>` : ''}${project.date ? `<span>${esc(project.date)}</span>` : ''}</div>
        ${people.length ? `<div class="tb-people">${people.map(([k, v]) => `<span><b>${k}:</b> ${esc(v)}</span>`).join('')}</div>` : ''}
        ${project.notes ? `<div class="tb-notes"><b>Notes:</b> <span>${esc(project.notes)}</span></div>` : ''}
        <div class="tb-title${title.length > 40 ? ' long' : title.length > 22 ? ' mid' : ''}">${up(title)}</div>
        <div class="tb-num"><span>Sheet</span><b>${esc(number)}</b><em>${esc(today)}</em></div>
    </header>`;
}

function sheet(project, title, number, body, kind) {
    const z = sheetOf(project);
    return `<section class="sheet" data-paper="${z.key}" style="--k:${z.k.toFixed(5)};aspect-ratio:${z.w} / ${z.h}">${titleBlock(project, title, number, kind)}<div class="sheet-main">${body}
        <div class="rev">${esc(project.revision ? `rev ${project.revision}` : "")}</div></div></section>`;
}

function callout(n, title, caption) {
    return `<div class="callout"><span class="ring">${n}</span><div><b>${up(title)}</b><p>${esc(caption)}</p></div></div>`;
}

// ---- diagram ---------------------------------------------------------------
function nameBox(row, end, side) {
    const ch = row.link;
    if (row.spare) return `<div class="box ${side} spare"><span>spare</span></div>`;
    if (row.bar && row.bar[end].some(r => r.kind === 'join')) return `<div class="box ${side} barrel" title="${esc(ch.name || '')} · barrel panel ${esc(row.bar[end][0].locName || '')}"><b>⊂⊃&nbsp;Barrel</b></div>`;
    const name = (end === 'a' ? ch.aName : ch.bName) || '';
    return `<div class="box ${side}" data-box="${esc(ch.id)}" data-end="${end}" title="Click to change this device"><b>${esc(name || ch.name || '—')}</b></div>`;
}

// Near end in strand order; the far end with each duplex pair flipped, as
// the pair crosses over (1 Blue, 2 Orange  ->  2 Orange, 1 Blue).
function strandBox(link, asg, cable, end, far) {
    let order = [...asg.strands];
    if (far && flowOf(link) === 'duplex') {
        order = [];
        for (let i = 0; i < asg.strands.length; i += 2) order.push(...asg.strands.slice(i, i + 2).reverse());
    }
    return `<div class="strands">${order.map(s =>
        `<div class="st">${swatchHTML(s, cable)}${esc(strandName(s, cable))}${endPatched(link, end) ? `<b class="ok" title="Patched at this end${patchedBy(link, end) ? ` by ${esc(patchedBy(link, end))}` : ''}">✓</b>` : ''}</div>`).join('')}</div>`;
}

const L_cable = (project, id) => (project.cables || []).find(c => c.id === id);
const barsAt = (result, id, le, L) => (result.barrels ? result.barrels.at(id, le) : []).map(r => Object.assign(r, { locName: (L.loc[r.loc] || {}).name || '' }));

// What a barreled end says in the converter column: "→ TAC24 Red 7, 8 →
// SR CVT4k OPT 1" through to another fiber, or "LC–LC barrel → ST jumper".
function barrelText(project, result, row, end) {
    const rows = row.bar ? row.bar[end] : [];
    if (!rows.length) return '';
    const r = rows[0], link = row.link;
    if (r.kind === 'join') {
        const mine = r.ends[0][0] === link.id && r.ends[0][1] === end;
        const other = mine ? r.cable2 : r.cable;
        // "Barrel from TAC A #1 (blue)": the fiber and strand on the far side of the barrel
        const nums = rows.map(x => (mine ? x.strand2 : x.strand));
        const strandTxt = nums.map(n => { const w = strandColorWords(n, other); return `#${n}${w ? ` (${w})` : ''}`; }).join(', ');
        return `⊂⊃ Barrel from ${other.name || cableTitle(other)} ${strandTxt}`;
    }
    const conv = end === 'a' ? link.aConv : link.bConv;
    return `⊂⊃ ${barrelNames(rows)} ${r.type} barrel${conv ? ` → ${String(r.out).replace(/ duplex$/, '')}→${String(conv).replace(/ duplex$/, '')} jumper` : ''}`;
}

// Three short lines: the one fiber, "⊂⊃ Barrel", the other fiber: the strands either side of a
// barrel, read left to right as the sheet reads (the far fiber first on the left).
function barrelJoinLabel(row, end, side) {
    const rows = row.bar[end].filter(x => x.kind === 'join');
    const one = (cab, n) => { const w = strandColorWords(n, cab); return `${cab.name || cableTitle(cab)} ${n}${w ? ` (${w})` : ''}`; };
    const mineFirst = x => x.ends[0][0] === row.link.id && x.ends[0][1] === end;
    // one line per strand pair: each strand here meets one strand there
    return rows.map(x => {
        const here = one(mineFirst(x) ? x.cable : x.cable2, mineFirst(x) ? x.strand : x.strand2);
        const there = one(mineFirst(x) ? x.cable2 : x.cable, mineFirst(x) ? x.strand2 : x.strand);
        return side === 'l' ? [there, here] : [here, there];
    });
}

// One sheet per pair of locations; left is the pair's first-made location.
// Rows run in fiber order, then strand order, as the patch sheet reads.
function sections(project, result, opts = {}) {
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
        const bar = { a: barsAt(result, link.id, 'a', L), b: barsAt(result, link.id, 'b', L) };
        const nameAt = end => (bar[end].some(r => r.kind === 'join') ? `#barrel|${link.id}` : '')
            || ((end === 'a' ? link.aName : link.bName) || '').trim().toLowerCase() || `#${link.id}`;
        pairs.get(key).rows.push({ link, asg, leftEnd, rightEnd, ld: nameAt(leftEnd), rd: nameAt(rightEnd), cab: asg.cableId, bar });
    }
    // Every strand, not only the connected ones: a spare row per free strand
    // (a bad one says so), to click a new channel onto.
    // A fiber with nothing on it yet always shows its strands, so a new
    // fiber lands on the sheet ready to click channels onto.
    for (const c of project.cables || []) {
        if (!opts.all && Object.keys((result.usage && result.usage[c.id]) || {}).length) continue;
        if (!L.loc[c.fromLoc] || !L.loc[c.toLoc]) continue;
        const [left, right] = locOrder.indexOf(c.fromLoc) <= locOrder.indexOf(c.toLoc) ? [c.fromLoc, c.toLoc] : [c.toLoc, c.fromLoc];
        const key = `${left}|${right}`;
        if (!pairs.has(key)) pairs.set(key, { left, right, rows: [] });
        const used = (result.usage && result.usage[c.id]) || {};
        const bad = new Set((c.bad || []).map(Number));
        const leftEnd = c.fromLoc === left ? 'a' : 'b', rightEnd = leftEnd === 'a' ? 'b' : 'a';
        for (let st = 1; st <= c.strands; st++) {
            if (used[st]) continue;
            pairs.get(key).rows.push({ spare: true, bad: bad.has(st), link: { id: `spare:${c.id}:${st}`, strands: 1, flow: 'a2b' },
                asg: { cableId: c.id, strands: [st] }, leftEnd, rightEnd, ld: '#spare', rd: '#spare', cab: c.id, bar: null });
        }
    }
    const out = [...pairs.values()].sort((x, y) =>
        locOrder.indexOf(x.left) - locOrder.indexOf(y.left) || locOrder.indexOf(x.right) - locOrder.indexOf(y.right));
    for (const sec of out) {
        sec.rows.sort((x, y) => cableOrder.indexOf(x.asg.cableId) - cableOrder.indexOf(y.asg.cableId)
            || Math.min(...x.asg.strands) - Math.min(...y.asg.strands));
    }
    // Breakouts: short fibers (12 strands or fewer) fanning out from one
    // device to several places share a sheet, the device on the left.
    const merged = breakouts(out, L, sheetOf(project).per, sheetOf(project).cap);
    out.length = 0; out.push(...merged);
    // A sheet holds 24 strands at most, one TAC 24's worth: a bigger fiber
    // goes on over more sheets, 1-24, 25-48..., and small fibers between the
    // same two places share a sheet while they fit.
    const Z = sheetOf(project), PER = Z.per, CAP = Z.cap;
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
            if (g && g.u + unitOf(L.cable[b.cab], PER) <= CAP + 0.0001 && g.blocks.every(x => x.cab !== b.cab)) { g.blocks.push(b); g.n += size(b); g.u += unitOf(L.cable[b.cab], PER); }
            else groups.push({ blocks: [b], n: size(b), u: unitOf(L.cable[b.cab], PER) });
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

// How much of a sheet a fiber takes: one 24 fills it, two 12s, three 8s, four
// 6s or eight 4s do (a size between is rounded up to the next). Fibers bigger
// than 24 fill whole sheets.
const unitOf = (c, per = 24) => { const s = (c && c.strands) || 24; return s <= 4 ? 1 / 8 : s <= 6 ? 1 / 4 : s <= 8 ? 1 / 3 : s <= 12 ? 1 / 2 : s <= 24 ? 1 : Math.min(s, per) / 24; };
const unitsOf = (sec, L, per) => [...new Set(sec.rows.map(r => r.asg.cableId))].reduce((n, id) => n + unitOf(L.cable[id], per), 0);
// Fibers that start at the same location share a sheet while they fit.
function breakouts(secs, L, per = 24, cap = 1) {
    const hubsOf = sec => {
        if (unitsOf(sec, L, per) >= cap) return [];
        return [{ side: 'l', key: sec.left }, { side: 'r', key: sec.right }];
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
        if (!g || unitsOf(g, L, per) + unitsOf(s2, L, per) > cap + 0.0001) {
            g = { left: s2.left, right: s2.right, rights: [], rows: [], breakout: true };
            open.set(hub.key, g); out.push(g);
        }
        g.rows.push(...s2.rows);
        if (!g.rights.includes(s2.right)) g.rights.push(s2.right);
    }
    for (const g of out) if (g.breakout && g.rights.length < 2) delete g.breakout;
    return out;
}

// Columns: device | port | at the left | cable | at the right | port | device,
// a device box spanning all of its rows.
export function renderDiagram(project, result, opts = {}) {
    const L = lookup(project);
    let html = '';
    let n = 0;
    for (const sec of sections(project, result, opts)) {
        n++;
        const ln = (L.loc[sec.left] || {}).name || '?';
        const rn = sec.breakout ? 'far end' : (L.loc[sec.right] || {}).name || '?';
        const nb = s => String(s || '?').trim().replace(/\s+/g, '\u00a0');
        const rWhere = sec.breakout ? sec.rights.map(id => nb((L.loc[id] || {}).name)).join(' / ') : nb(rn);
        const spans = key => {
            const out = []; let start = 0;
            sec.rows.forEach((r, i) => {
                if (i + 1 === sec.rows.length || sec.rows[i + 1][key] !== r[key]) { out.push([start, i - start + 1, r[key]]); start = i + 1; }
            });
            return out;
        };
        const row0 = 2;
        let cells = '';
        for (const [start, k, key] of spans('ld')) if (!String(key).startsWith('#barrel')) cells += `<div class="dg-dev" style="grid-column:1;grid-row:${row0 + start} / span ${k}">${nameBox(sec.rows[start], sec.rows[start].leftEnd, 'l')}</div>`;
        // one cable bubble per fiber, its channels fanning in from both sides
        // (drawFans draws the lines once the sheet is on screen)
        for (const [start, k, cid] of spans('cab')) {
            const c = L.cable[cid];
            const pill = [c.name || cableTitle(c), cableTypeLine(c), lengthText(c), MODES[c.mode]].filter(Boolean).map(x => `<span class="pl">${esc(x)}</span>`).join('');
            const split = sec.rows.slice(start, start + k).some(r => r.asg.split);
            const all = (L.chOn[cid] || []);
            const ends = all.length * 2, done = all.reduce((n, x) => n + endPatched(x, 'a') + endPatched(x, 'b'), 0);
            const tally = done ? (done === ends ? '✓ all patched' : `${done}/${ends} ends patched`) : '';
            cells += `<div class="dg-cell cab fan" data-sec="${n}" data-start="${start}" data-count="${k}" style="grid-column:4;grid-row:${row0 + start} / span ${k}">
                <svg class="fan-lines" aria-hidden="true"></svg><span class="pill${split ? ' warn' : ''}" data-pill="${esc(cid)}" title="Click to change this fiber">${pill}${tally ? `<b class="tally${done === ends ? ' all' : ''}">${esc(tally)}</b>` : ''}</span></div>`;
        }
        for (const [start, k, key] of spans('rd')) if (!String(key).startsWith('#barrel')) cells += `<div class="dg-dev" style="grid-column:7;grid-row:${row0 + start} / span ${k}">${nameBox(sec.rows[start], sec.rows[start].rightEnd, 'r')}</div>`;
        sec.rows.forEach((row, i) => {
            const { link, asg, leftEnd, rightEnd } = row;
            const c = L.cable[asg.cableId];
            const r = row0 + i;
            if (row.spare) {
                const s0 = asg.strands[0];
                const cell = (col, inner = '', extra = '') => `<div class="dg-cell sp${row.bad ? ' bad' : ''}" data-spare="${esc(c.id)}:${s0}" ${extra} title="${row.bad ? 'Marked bad' : 'Free strand: click to add a channel here'}" style="grid-column:${col};grid-row:${r}">${inner}</div>`;
                const sb = `<div class="strands"><div class="st">${swatchHTML(s0, c)}${esc(strandName(s0, c))}${row.bad ? ' <b class="badx">✕ bad</b>' : ''}</div></div>`;
                cells += cell(2, row.bad ? '' : '<span class="add">+ add</span><span class="port blank">&nbsp;</span>')
                    + cell(3, sb, `data-sec="${n}" data-side="l" data-row="${i}"`) + cell(5, sb, `data-sec="${n}" data-side="r" data-row="${i}"`)
                    + cell(6, row.bad ? '' : '<span class="add">+ add</span><span class="port blank">&nbsp;</span>');
                return;
            }
            const joined = end => row.bar && row.bar[end].some(x => x.kind === 'join');
            // what feeds it or where it goes, typed right here (patch mode fills the same)
            const sigIn = end => {
                const v = patchSignal(link, end), src = end === inputEnd(link);
                return `<input class="sig-in${v ? ' has' : ''}" data-sig="${esc(link.id)}|${end}" value="${esc(v)}" placeholder="+" title="${src ? 'Add the source: what feeds it here' : 'Add the destination: where it goes here'}" size="${v ? v.length + 1 : 1}">`;
            };
            // the port is typed right here too, the same way as the source
            const portIn = end => {
                const v = (end === 'a' ? link.aPort : link.bPort) || link.name || '';
                return `<input class="port-in" data-port="${esc(link.id)}|${end}" value="${esc(v)}" placeholder="port" title="Click to type the port" size="${Math.max(v.length, 2)}">`;
            };
            const port = end => (joined(end) ? `⊂⊃ ${esc(barrelNames(row.bar[end]))}` : portIn(end) + ' ' + sigIn(end) + (link.tag ? ` <small class="nm">${esc(link.tag)}</small>` : ''));
            const d = `data-ch="${esc(link.id)}" draggable="true" title="${esc([link.name, channelTypeOf(link.type).short, 'drag onto another channel to swap'].filter(Boolean).join(' · '))}"`;
            // a converter or a barrel that isn't joined to another fiber: a small
            // chip beside the port, on the side nearest the cable
            const convT = end => { const b = barrelText(project, result, row, end); const t = b || converterText(link, c, end); return { t, b }; };
            const chip = end => { const { t, b } = convT(end); return t ? `<span class="conv${b ? ' bar' : ''}">${esc(t)}</span>` : ''; };
            // a barrel through to another fiber is one box over the device,
            // port and barrel columns: "Barrel: TAC B 5 (slate) to TAC A 9 (yellow)"
            const merged = (end, col, side) => `<div class="dg-dev bar-join${endPatched(link, end) ? ' pt' : ''}" ${d} data-le="${end}" style="grid-column:${col} / span 2;grid-row:${r}"><div class="box ${side} barrel">${barrelJoinLabel(row, end, side).map(([x, y]) => `<span>${esc(x)}</span><b>⊂⊃ Barrel</b><span>${esc(y)}</span>`).join('')}</div></div>`;
            const leftCells = joined(leftEnd) ? merged(leftEnd, 1, 'l') : `
                <div class="dg-cell ch${convT(leftEnd).t ? ' ext' : ''}${endPatched(link, leftEnd) ? ' pt' : ''}" ${d} data-le="${leftEnd}" style="grid-column:2;grid-row:${r}"><span class="port">${port(leftEnd)}</span>${chip(leftEnd)}</div>`;
            const rightCells = joined(rightEnd) ? merged(rightEnd, 6, 'r') : `
                <div class="dg-cell ch${convT(rightEnd).t ? ' ext' : ''}${endPatched(link, rightEnd) ? ' pt' : ''}" ${d} data-le="${rightEnd}" style="grid-column:6;grid-row:${r}">${chip(rightEnd)}<span class="port">${port(rightEnd)}</span></div>`;
            cells += `
                ${leftCells}
                <div class="dg-cell ch${endPatched(link, leftEnd) ? ' pt' : ''}" ${d} data-le="${leftEnd}" data-sec="${n}" data-side="l" data-row="${i}" style="grid-column:3;grid-row:${r}">${strandBox(link, asg, c, leftEnd, false)}</div>
                <div class="dg-cell ch${endPatched(link, rightEnd) ? ' pt' : ''}" ${d} data-le="${rightEnd}" data-sec="${n}" data-side="r" data-row="${i}" style="grid-column:5;grid-row:${r}">${strandBox(link, asg, c, rightEnd, true)}</div>
                ${rightCells}`;
        });
        const shared = new Set(sec.rows.map(r => r.asg.cableId)).size > 1;
        const body = `<div class="dg${sec.rows.length > 8 ? ' dense' : ''}${shared ? ' multi' : ''}">
              <div class="dg-h">${up(ln)}</div><div class="dg-h">Port</div><div class="dg-h">At ${up(ln)}</div><div class="dg-h">Cable</div>
              <div class="dg-h">At ${up(rn)}</div><div class="dg-h">Port</div><div class="dg-h">${sec.breakout ? 'DEVICE' : up(rn)}</div>
              ${cells}
            </div>
            `;
        
        html += sheet(project, `${nb(ln)} → ${rWhere}${sec.part ? ` · ${sec.part}` : ''}`, `${project.sheetPrefix || ''}${n}`, body);
    }

    html += renderBarrels(project, result, n);

    const unassigned = (project.channels || []).filter(l => !result.assignments[l.id]);
    if (unassigned.length) {
        const rows = unassigned.map(l => {
            const pr = result.problems.find(p => p.linkId === l.id);
            const c = L.cable[l.cableId];
            const at = l.homeLoc ? [((L.loc[l.homeLoc] || {}).name || ''), l.aName, l.aPort].filter(Boolean).join(' · ') : '';
            return `<tr class="click" data-pick="${esc(l.id)}" title="Click to put it on a fiber"><td><b>${esc(l.name || 'Channel')}</b></td><td>${esc(channelTypeOf(l.type).short)}</td><td>${esc(at || '—')}</td><td>${esc(c ? c.name : '—')}</td><td>${esc(pr ? pr.msg : '')}</td></tr>`;
        }).join('');
        html += `<section class="sheet loose"><div class="sheet-main"><h2 class="sheet-h">NOT ASSIGNED</h2>
            <table class="map"><tr><th>Channel</th><th>Type</th><th>Waiting at</th><th>Fiber</th><th>Why</th></tr>${rows}</table>
            <p class="caption">These channels are left off the drawing until they have strands. They do not print.</p></div></section>`;
    }
    if (!html) {
        html = sheet(project, 'Fiber', '1', `<p class="caption">Nothing to draw yet. Tap LOCATIONS to add the places your fiber runs between, then + ADD FIBER. A new fiber shows every strand here: tap one to put a signal on it.</p>`);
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
    if (!cables.length) return sheet(project, 'Strand map', `${project.sheetPrefix || ''}2`, '<p class="caption">No fiber cables yet.</p>');

    // A page holds one fiber, 24 strands at most: a bigger fiber goes on
    // over as many pages as it needs. Each page's type is sized so its rows
    // fit inside the border.
    const pages = []; // [{ blocks: [{ html, rows }] }]
    const Z = sheetOf(project), PER_PAGE = Z.per;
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
                        <td>${esc(portA || link.name || '')}${link.tag ? ` <small class="nm">${esc(link.tag)}</small>` : ''}${patchSignal(link, endA) ? ` <b class="sig">${esc(patchSignal(link, endA))}</b>` : ''}${converterText(link, c, endA) ? ` <small class="cv">via ${esc(converterText(link, c, endA))}</small>` : ''}</td>
                        <td>${esc([portB, devB.name ? `on ${devB.name}` : ''].filter(Boolean).join(' ') || link.name || '')}${patchSignal(link, endB) ? ` <b class="sig">${esc(patchSignal(link, endB))}</b>` : ''}${converterText(link, c, endB) ? ` <small class="cv">via ${esc(converterText(link, c, endB))}</small>` : ''}</td>
                        <td class="sn${okB ? ' pt' : ''}">${okB ? tick : ''}${sn(s)}${two ? `<em>${esc(roleB)}</em>` : ''}</td></tr>`;
                }).join('');
            }
            const part = chunks > 1 ? ` · STRANDS ${lo}–${hi}` : '';
            pages.push({ blocks: [{ rows: rowCount + 2, html: `<h3 class="map-h">${up(cableHeading(c))}${part}</h3>
                <table class="map"><tr><th>At ${up(an)}</th><th>Port</th><th>${up(bn)}</th><th>At ${up(bn)}</th></tr>${rows}</table>` }] });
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
    const fill = pg => pg.blocks.reduce((n, x) => n + x.rows, 0);
    // a taller sheet takes several fibers to a page (Letter keeps one a page, as it always has)
    if (Z.tall > 1) for (let i = 0; i + 1 < pages.length;) {
        if (fill(pages[i]) + fill(pages[i + 1]) <= 30 * Z.tall) pages[i].blocks.push(...pages.splice(i + 1, 1)[0].blocks); else i++;
    }
    const last = pages[pages.length - 1];
    if (last && fill(last) + pullRows <= 30 * Z.tall) last.blocks.push({ html: pull, rows: pullRows });
    else pages.push({ blocks: [{ html: pull, rows: pullRows }] });
    const first = Math.max(1, sections(project, result).length) + 1;
    // About 25 rows at 1.3cqw fill the drawing area; more rows, smaller type.
    return pages.map((pg, i) => {
        const fs = Math.min(1.3, 33 * Z.tall / Math.max(1, fill(pg)));
        const note = editable && i === 0 ? `<p class="caption noprint" style="margin:0 0 calc(.6 * var(--cq))">Every strand is listed so you can click one to mark it bad or good. Printed, spare runs collapse to one line.</p>` : '';
        return sheet(project, 'Strand map', `${project.sheetPrefix || ''}${first + i}`,
            `${note}<div class="map-page" style="--fs:calc(${fs.toFixed(3)} * var(--cq))">${pg.blocks.map(x => x.html).join('')}</div>`);
    }).join('');
}

// A typed signal is as wide as its own text. The size attribute guesses from
// an average letter, which is too narrow for bold capitals (COUNTDOWN was cut
// off), so the text is measured in its real font and the width set in em,
// which keeps it right when the sheet scales or prints.
let measureCtx;
export function sizeSignals(root) {
    measureCtx = measureCtx || document.createElement('canvas').getContext('2d');
    const inputs = [...root.querySelectorAll('input.sig-in, input.port-in')];
    // read everything first, then write: sizing one box at a time (read, write, read, write...)
    // makes the browser lay the whole sheet out again for every box
    const widths = inputs.map(inp => {
        if (!inp.value) return '';
        const cs = getComputedStyle(inp), px = parseFloat(cs.fontSize);
        if (!px) return null;
        measureCtx.font = `${cs.fontStyle} ${cs.fontWeight} ${px}px ${cs.fontFamily}`;
        const ls = parseFloat(cs.letterSpacing) || 0;
        const w = measureCtx.measureText(inp.value).width + ls * inp.value.length;
        // the text, its side padding (.2em each) and a little room to spare
        return `${(w / px + 0.55).toFixed(3)}em`;
    });
    inputs.forEach((inp, i) => { if (widths[i] !== null) inp.style.width = widths[i]; });
}

// The fan: from each channel's strand box, a line runs into the fiber's one
// cable bubble, and out of it to the strand box at the far end. Drawn after
// the sheet is laid out, and again whenever it changes size.
//
// Done in passes (all the reads of a pass, then all the writes) so the browser
// lays the sheets out a handful of times, not once per sheet and per line.
export function drawFans(root) {
    const NS = 'http://www.w3.org/2000/svg';
    sizeSignals(root);
    // a diagram wider or taller than its sheet shrinks to fit, so no text is cut off
    // Sizes are kept in cqw (hundredths of the sheet's width) so the same
    // fit holds when the sheet is printed at a different size.
    const dgs = [...root.querySelectorAll('.dg')];
    // pass 1: undo the last fit and let each diagram take its natural width
    for (const dg of dgs) {
        dg.style.width = ''; dg.style.transform = ''; dg.style.marginBottom = ''; dg.style.marginLeft = ''; dg.style.rowGap = '';
    }
    // pass 2: measure the room each sheet leaves (the diagram at its natural width)
    const fit = [];
    for (const dg of dgs) {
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
        const aspect = sheet.clientHeight / sheet.clientWidth;
        const roomH = sheet.clientWidth * aspect - parseFloat(sc.paddingTop) - parseFloat(sc.paddingBottom)
            - (tb ? tb.offsetHeight : 0) - parseFloat(ps.paddingTop) - parseFloat(ps.paddingBottom) - below
            - sheet.clientWidth * aspect * 0.08 * (+getComputedStyle(sheet).getPropertyValue('--k') || 1); // a strip at the bottom is kept for notes
        fit.push({ dg, unit, room, roomH });
    }
    for (const f of fit) f.dg.style.width = 'max-content';
    // pass 3: the natural size, and how far it must scale
    for (const f of fit) {
        const { dg, room, roomH } = f;
        // tracks can run past the grid's own box, so take the wider of the two
        const natural = Math.max(dg.getBoundingClientRect().width, dg.scrollWidth);
        const tall = dg.offsetHeight;
        // grow small sheets and shrink full ones, so the drawing always fills the page
        f.k = Math.min(1.6, room / natural, roomH > 0 ? roomH / tall : 1.6);
    }
    // scaled, it still reaches both edges of the sheet: the cable column takes up the slack
    for (const f of fit) {
        const { dg, k, unit, room } = f;
        dg.style.width = Math.abs(k - 1) < 0.005 ? '' : `${room / k / unit}cqw`;
        if (Math.abs(k - 1) >= 0.005) dg.style.transform = `scale(${k})`;
    }
    // pass 4: when the width is what holds it back, spread the rows out so the
    // drawing still runs down to the notes strip at the bottom
    for (const f of fit) {
        const { dg, k, roomH } = f;
        const rows = getComputedStyle(dg).gridTemplateRows.split(' ').length;
        const slack = roomH - dg.offsetHeight * k;
        f.gap = roomH > 0 && slack > 4 && (rows > 12 || (dg.classList.contains('multi') && rows > 3)) ? slack / k / (rows - 1) / f.unit : null;
    }
    for (const f of fit) if (f.gap !== null) f.dg.style.rowGap = `${f.gap}cqw`;
    // pass 5: pull the page back up by the room scaling freed
    for (const f of fit) f.mb = -f.dg.offsetHeight * (1 - f.k) / f.unit;
    for (const f of fit) f.dg.style.marginBottom = `${f.mb}cqw`;

    // the fan lines: measure every cell and strand box, then draw
    const stepsOf = new Map();    // each diagram's strand boxes, found once
    const strandBoxes = dg => {
        let m = stepsOf.get(dg);
        if (!m) {
            m = new Map();
            for (const el of dg.querySelectorAll('.dg-cell[data-side][data-row]')) m.set(`${el.dataset.sec}|${el.dataset.side}|${el.dataset.row}`, el);
            stepsOf.set(dg, m);
        }
        return m;
    };
    const draws = [];
    for (const cell of root.querySelectorAll('.dg-cell.fan')) {
        const svg = cell.querySelector('svg.fan-lines'), pill = cell.querySelector('.pill');
        const dg = cell.closest('.dg');
        if (!svg || !pill || !dg) continue;
        const box = cell.getBoundingClientRect(), pb = pill.getBoundingClientRect();
        if (!box.width) continue;
        const sec = cell.dataset.sec, start = +cell.dataset.start, count = +cell.dataset.count;
        const py = pb.top + pb.height / 2 - box.top;
        const pl = pb.left - box.left, pr = pb.right - box.left, w = box.width;
        const boxes = strandBoxes(dg), paths = [];
        for (let i = start; i < start + count; i++) {
            for (const side of ['l', 'r']) {
                const st = boxes.get(`${sec}|${side}|${i}`);
                if (!st) continue;
                const r = st.getBoundingClientRect();
                const y = r.top + r.height / 2 - box.top;
                const [x0, x1] = side === 'l' ? [0, pl] : [w, pr];
                const mid = (x0 + x1) / 2;
                paths.push(`M${x0},${y} C${mid},${y} ${mid},${py} ${x1},${py}`);
            }
        }
        draws.push({ svg, w, h: box.height, sw: (1.5 * w / (cell.offsetWidth || w)).toFixed(3), paths });
    }
    for (const d of draws) {
        const { svg } = d;
        // in the cell's own box, stretched with it, so a print layout keeps it
        svg.setAttribute('viewBox', `0 0 ${d.w} ${d.h}`);
        svg.setAttribute('preserveAspectRatio', 'none');
        svg.replaceChildren();
        // the lines as thick as the straight runs beside them (1.5px, scaled
        // with the diagram), so each one meets its curve without a step
        svg.setAttribute('stroke-width', d.sw);
        for (const dd of d.paths) {
            const path = document.createElementNS(NS, 'path');
            path.setAttribute('d', dd);
            svg.appendChild(path);
        }
    }
}

// ---- barrels -----------------------------------------------------------------
// One sheet per location with barrels: its barrel panel, barrel by barrel,
// so the crew there can couple every line from one page.
export function renderBarrels(project, result, n0 = 0) {
    if (!result.barrels) return '';
    const L = lookup(project);
    let html = '', n = n0;
    const st = (s, c) => `${swatchHTML(s, c)}${esc(strandName(s, c))}`;
    const devAt = (ch, le) => [le === 'a' ? ch.aName : ch.bName, le === 'a' ? ch.aPort : ch.bPort].filter(Boolean).join(' ');
    for (const loc of project.locations || []) {
        const rows = result.barrels.byLoc.get(loc.id);
        if (!rows || !rows.length) continue;
        n++;
        const body = rows.map(r => {
            const cname = c => esc(c.name || cableTitle(c));
            let out, line;
            if (r.kind === 'join') {
                out = `${cname(r.cable2)} ${st(r.strand2, r.cable2)}`;
                const a = throughEnd(project, result, r.ch, r.le === 'a' ? 'b' : 'a');
                const b = throughEnd(project, result, r.other, r.ole === 'a' ? 'b' : 'a');
                line = `<b>${esc(r.ch.name || '')}</b><br>${esc(devAt(a.ch, a.le) || '—')} → ${esc(devAt(b.ch, b.le) || '—')}`;
            } else {
                const conv = r.le === 'a' ? r.ch.aConv : r.ch.bConv;
                out = conv ? `${esc(String(r.out).replace(/ duplex$/, ''))} → ${esc(String(conv).replace(/ duplex$/, ''))} jumper` : 'straight to the gear';
                line = `<b>${esc(r.ch.name || '')}</b><br>${esc(devAt(r.ch, r.le) || '—')}`;
            }
            return `<tr><td><b>${esc(r.n)}</b></td><td>${cname(r.cable)} ${st(r.strand, r.cable)}</td><td>${esc(r.type)}</td><td>${out}</td><td>${line}</td></tr>`;
        }).join('');
        const tbl = `<table class="map barrels"><tr><th>Barrel</th><th>Fiber in</th><th>Barrel</th><th>Out to</th><th>Line, end to end</th></tr>${body}</table>
`;
        html += sheet(project, `${loc.name}`, `${project.sheetPrefix || ''}${n}`, tbl, 'Barrels');
    }
    return html;
}
