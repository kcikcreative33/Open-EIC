// The paper sheets: the fiber diagram (one row per link, the pair flipped
// at the far end) and the strand map (one table per cable, every strand).
import {
    strandName, swatchHTML, strandsAtEnd, strandRole, cablePill, cableTitle,
    connectorText, lengthText, MODES, deviceTypeOf, linkEndAtCableEnd, esc,
} from './shared.js';

export function lookup(project) {
    const byId = list => Object.fromEntries((list || []).map(x => [x.id, x]));
    return {
        loc: byId(project.locations), cable: byId(project.cables),
        dev: byId(project.devices), link: byId(project.links),
    };
}

function sheetHead(project, title) {
    const meta = [project.venue, project.date].filter(Boolean).map(esc).join(' · ');
    return `<div class="sheet-head"><h2>${esc(title)}</h2>
        <div class="meta"><b>${esc(project.name || '')}</b>${meta ? `<br>${meta}` : ''}</div></div>`;
}

function deviceBox(d) {
    const kind = d ? deviceTypeOf(d.type).label : '';
    return `<div class="box"><b>${esc(d ? d.name : '?')}</b><span>${esc(kind)}</span></div>`;
}

// Near end in strand order; the far end with each duplex pair flipped,
// as the pair crosses over (1 Blue, 2 Orange  ->  2 Orange, 1 Blue).
function strandBox(link, asg, cable, end, far) {
    const roles = strandsAtEnd(link, asg.strands, end);
    const roleOf = s => (roles.find(r => r.strand === s) || {}).role || '';
    let order = [...asg.strands];
    if (far && (link.flow || 'duplex') === 'duplex') {
        order = [];
        for (let i = 0; i < asg.strands.length; i += 2) order.push(...asg.strands.slice(i, i + 2).reverse());
    }
    return `<div class="strands">${order.map(s =>
        `<div class="st">${swatchHTML(s, cable)}${esc(strandName(s, cable))}<em>${esc(roleOf(s))}</em></div>`).join('')}</div>`;
}

// Location pairs, each a sheet; left is the pair's first-made location.
// Columns as LED Raster Designer's fiber page: device | port | strands |
// cable | strands | port | device, a device box spanning all its ports.
export function renderDiagram(project, result) {
    const L = lookup(project);
    const { assignments, problems } = result;
    const locOrder = (project.locations || []).map(l => l.id);
    const devOrder = (project.devices || []).map(d => d.id);
    const pairs = new Map();
    for (const link of project.links || []) {
        const asg = assignments[link.id];
        if (!asg) continue;
        const la = (L.dev[link.aDevice] || {}).locationId, lb = (L.dev[link.bDevice] || {}).locationId;
        const [left, right] = locOrder.indexOf(la) <= locOrder.indexOf(lb) ? [la, lb] : [lb, la];
        const key = `${left}|${right}`;
        if (!pairs.has(key)) pairs.set(key, { left, right, rows: [] });
        const leftEnd = la === left ? 'a' : 'b';
        const rightEnd = leftEnd === 'a' ? 'b' : 'a';
        const devOf = end => (end === 'a' ? link.aDevice : link.bDevice);
        pairs.get(key).rows.push({ link, asg, leftEnd, rightEnd, ld: devOf(leftEnd), rd: devOf(rightEnd) });
    }
    const cableOrder = (project.cables || []).map(c => c.id);
    const sections = [...pairs.values()].sort((x, y) =>
        locOrder.indexOf(x.left) - locOrder.indexOf(y.left) || locOrder.indexOf(x.right) - locOrder.indexOf(y.right));

    let html = '';
    for (const sec of sections) {
        const ln = (L.loc[sec.left] || {}).name || '?', rn = (L.loc[sec.right] || {}).name || '?';
        sec.rows.sort((x, y) => devOrder.indexOf(x.ld) - devOrder.indexOf(y.ld)
            || cableOrder.indexOf(x.asg.cableId) - cableOrder.indexOf(y.asg.cableId)
            || Math.min(...x.asg.strands) - Math.min(...y.asg.strands));
        // runs of the same device down a side share one box
        const spans = key => {
            const out = []; let start = 0;
            sec.rows.forEach((r, i) => {
                if (i + 1 === sec.rows.length || sec.rows[i + 1][key] !== r[key]) { out.push([start, i - start + 1, r[key]]); start = i + 1; }
            });
            return out;
        };
        const row0 = 2;
        let cells = '';
        for (const [start, n, d] of spans('ld')) {
            cells += `<div class="dg-dev${start ? ' sep' : ''}" style="grid-column:1;grid-row:${row0 + start} / span ${n}">${deviceBox(L.dev[d])}</div>`;
        }
        for (const [start, n, d] of spans('rd')) {
            cells += `<div class="dg-dev${start ? ' sep' : ''}" style="grid-column:7;grid-row:${row0 + start} / span ${n}">${deviceBox(L.dev[d])}</div>`;
        }
        sec.rows.forEach(({ link, asg, leftEnd, rightEnd }, i) => {
            const c = L.cable[asg.cableId];
            const r = row0 + i;
            const port = end => esc((end === 'a' ? link.aPort : link.bPort) || link.name || '');
            const newDev = i > 0 && sec.rows[i - 1].ld !== sec.rows[i].ld;
            const pad = newDev ? ' sep' : '';
            cells += `
                <div class="dg-cell first${pad}" style="grid-column:2;grid-row:${r}"><span class="port">${port(leftEnd)}</span></div>
                <div class="dg-cell${pad}" style="grid-column:3;grid-row:${r}">${strandBox(link, asg, c, leftEnd, false)}</div>
                <div class="dg-cell${pad}" style="grid-column:4;grid-row:${r}"><div class="pillwrap"><span class="pill${asg.split ? ' warn' : ''}" title="${esc(connectorText(c))}">${esc(cablePill(c))}</span>${link.name ? `<small>${esc(link.name)}</small>` : ''}</div></div>
                <div class="dg-cell${pad}" style="grid-column:5;grid-row:${r}">${strandBox(link, asg, c, rightEnd, true)}</div>
                <div class="dg-cell last${pad}" style="grid-column:6;grid-row:${r}"><span class="port">${port(rightEnd)}</span></div>`;
        });
        html += `<section class="sheet">${sheetHead(project, `Fiber · ${ln} to ${rn}`)}
            <div class="dg">
              <div class="dg-h">${esc(ln)}</div><div class="dg-h">Port</div><div class="dg-h">At ${esc(ln)}</div><div class="dg-h">Cable</div>
              <div class="dg-h">At ${esc(rn)}</div><div class="dg-h">Port</div><div class="dg-h">${esc(rn)}</div>
              ${cells}
            </div>
            <p class="caption">One row per link. A duplex pair flips between its ends: the strand that transmits at one end receives at the other.</p>
        </section>`;
    }

    const unassigned = (project.links || []).filter(l => !assignments[l.id]);
    if (unassigned.length) {
        html += `<section class="sheet">${sheetHead(project, 'Not assigned')}
            <table class="map"><tr><th>Link</th><th>From</th><th>To</th><th>Why</th></tr>
            ${unassigned.map(l => {
                const pr = problems.find(p => p.linkId === l.id);
                const a = L.dev[l.aDevice], b = L.dev[l.bDevice];
                const at = d => d ? `${esc(d.name)} · ${esc((L.loc[d.locationId] || {}).name || '?')}` : '?';
                return `<tr><td><b>${esc(l.name || 'Link')}</b></td><td>${at(a)}</td><td>${at(b)}</td><td>${esc(pr ? pr.msg : '')}</td></tr>`;
            }).join('')}</table></section>`;
    }
    if (!html) {
        html = `<section class="sheet">${sheetHead(project, 'Fiber diagram')}
            <p class="caption">Nothing to draw yet. Add locations, fiber cables between them, the devices at each location, and the links that plug into the fiber. Strands are assigned automatically.</p></section>`;
    }
    return html;
}

export function cableHeading(c, L) {
    const mode = [MODES[c.mode], c.grade].filter(Boolean).join(' ');
    return ['Strand map', c.name || cableTitle(c), cableTitle(c), connectorText(c), mode, lengthText(c)]
        .filter(Boolean).join(' · ');
}

// One table per cable. `editable` makes each strand row toggle bad.
export function renderStrandMap(project, result, { editable = false } = {}) {
    const L = lookup(project);
    const cables = project.cables || [];
    if (!cables.length) {
        return `<section class="sheet">${sheetHead(project, 'Strand map')}<p class="caption">No fiber cables yet.</p></section>`;
    }
    const runs = cables.map(c => {
        const used = Object.keys(result.usage[c.id] || {}).length;
        const bad = (c.bad || []).length;
        return `<tr><td><b>${esc(c.name || cableTitle(c))}</b></td><td>${esc(cableTitle(c))}</td><td>${esc(connectorText(c))}</td>
            <td>${esc([MODES[c.mode], c.grade].filter(Boolean).join(' '))}</td><td>${esc(lengthText(c))}</td>
            <td>${esc((L.loc[c.fromLoc] || {}).name || '?')} ⇄ ${esc((L.loc[c.toLoc] || {}).name || '?')}</td>
            <td>${used} used · ${c.strands - used - bad} spare${bad ? ` · <b style="color:#a00">${bad} bad</b>` : ''}</td></tr>`;
    }).join('');
    let html = `<section class="sheet">${sheetHead(project, 'Fiber patch sheet')}
        <h3>Cable runs</h3>
        <table class="map"><tr><th>Cable</th><th>Type</th><th>Ends</th><th>Mode</th><th>Length</th><th>Between</th><th>Strands</th></tr>${runs}</table>`;

    for (const c of cables) {
        const an = (L.loc[c.fromLoc] || {}).name || '?', bn = (L.loc[c.toLoc] || {}).name || '?';
        const bad = new Set((c.bad || []).map(Number));
        const rows = [];
        for (let s = 1; s <= c.strands; s++) {
            const linkId = (result.usage[c.id] || {})[s];
            const link = linkId && L.link[linkId];
            const cls = bad.has(s) ? 'bad' : link ? '' : 'spare';
            const classes = [cls, editable ? 'click' : ''].filter(Boolean).join(' ');
            const attrs = (classes ? ` class="${classes}"` : '') + (editable
                ? ` data-cable="${esc(c.id)}" data-strand="${s}" title="Click to mark strand ${s} ${bad.has(s) ? 'good' : 'bad'}"` : '');
            const sn = `${swatchHTML(s, c)} ${esc(strandName(s, c))}${bad.has(s) ? '<span class="tag">BAD</span>' : ''}`;
            if (!link) {
                rows.push(`<tr${attrs}>
                    <td class="sn">${sn}</td><td>${bad.has(s) ? 'Do not use' : ''}</td><td class="role"></td>
                    <td>${bad.has(s) ? '' : 'spare'}</td><td class="role"></td><td></td></tr>`);
                continue;
            }
            const asg = result.assignments[linkId];
            const i = asg.strands.indexOf(s);
            const endA = linkEndAtCableEnd(asg, 'a'), endB = endA === 'a' ? 'b' : 'a';
            const at = end => {
                const d = L.dev[end === 'a' ? link.aDevice : link.bDevice];
                const port = end === 'a' ? link.aPort : link.bPort;
                return `<b>${esc(d ? d.name : '?')}</b>${port ? ` · ${esc(port)}` : ''}`;
            };
            rows.push(`<tr${attrs}>
                <td class="sn">${sn}</td><td>${at(endA)}</td><td class="role">${esc(strandRole(link, i, endA))}</td>
                <td>${esc(link.name || '')}${asg.locked ? ' 🔒' : ''}</td>
                <td class="role">${esc(strandRole(link, i, endB))}</td><td>${at(endB)}</td></tr>`);
        }
        html += `<h3>${esc(cableHeading(c, L))}</h3>
            <table class="map"><tr><th>Strand</th><th>At ${esc(an)}</th><th></th><th>Signal</th><th></th><th>At ${esc(bn)}</th></tr>${rows.join('')}</table>`;
    }
    html += editable ? `<p class="caption">Click any strand to mark it bad or good. Auto-assign never uses a bad strand.</p>` : '';
    return html + '</section>';
}
