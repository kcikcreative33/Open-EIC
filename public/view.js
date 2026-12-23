// The phone view: read-only, live. Pick the end you're standing at and
// every cable that lands there lists its strands from that end - what to
// plug each one into, transmit or receive, and where it comes out.
import { endPatched, autoAssign, converterText, strandName, strandSwatch, strandRole, linkEndAtCableEnd, cableTitle, connectorText, lengthText, MODES, esc } from './shared.js';

const $ = s => document.querySelector(s);
let project = null, result = null, lastUpdate = 0, prevRows = new Map();
let here = localGet('ofp.view.loc', '');

function localGet(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } }
function localSet(k, v) { try { localStorage.setItem(k, v); } catch { /* private */ } }

async function load() {
    const res = await fetch('/api/active', { cache: 'no-store' });
    project = await res.json();
    if (!project) { $('#list').innerHTML = '<div class="empty">No show is open on the planner yet.</div>'; return; }
    result = autoAssign(project);
    lastUpdate = Date.now();
    render();
}

function sw(n, c) {
    const s = strandSwatch(n, c);
    const bg = s.tracer ? `linear-gradient(135deg, ${s.base} 0 38%, ${s.tracer} 38% 62%, ${s.base} 62%)` : s.base;
    return `<i class="sw" style="background:${bg}"></i>`;
}

function render() {
    const P = project;
    $('#name').textContent = P.name || 'Fiber patch';
    if (P.id) $('#pm').href = `/p/${encodeURIComponent(P.id)}`;
    document.title = `${P.name || 'Fiber'} · patch`;
    const locs = P.locations || [];
    if (!locs.some(l => l.id === here)) here = locs[0]?.id || '';
    $('#locs').innerHTML = locs.map(l => `<button data-id="${esc(l.id)}" class="${l.id === here ? 'on' : ''}">${esc(l.name || '?')}</button>`).join('');

    const q = '';
    const showSpares = $('#spares').checked;
    const loc = id => (locs.find(l => l.id === id) || {}).name || '?';
    const cables = (P.cables || []).filter(c => c.fromLoc === here || c.toLoc === here);
    const seen = new Map();
    let html = '';
    for (const c of cables) {
        const myEnd = c.fromLoc === here ? 'a' : 'b';
        const far = loc(myEnd === 'a' ? c.toLoc : c.fromLoc);
        const bad = new Set((c.bad || []).map(Number));
        const rows = [];
        for (let s = 1; s <= c.strands; s++) {
            const linkId = (result.usage[c.id] || {})[s];
            const link = linkId && (P.channels || []).find(l => l.id === linkId);
            const name = strandName(s, c);
            let row;
            if (link) {
                const asg = result.assignments[linkId];
                const i = asg.strands.indexOf(s);
                const linkHere = linkEndAtCableEnd(asg, myEnd);
                const linkFar = linkHere === 'a' ? 'b' : 'a';
                const dh = { name: (linkHere === 'a' ? link.aName : link.bName) || '' }, df = { name: (linkFar === 'a' ? link.aName : link.bName) || '' };
                const ph = linkHere === 'a' ? link.aPort : link.bPort, pf = linkFar === 'a' ? link.aPort : link.bPort;
                const role = strandRole(link, i, linkHere), roleFar = strandRole(link, i, linkFar);
                const cls = role.startsWith('TX') ? 'tx' : role.startsWith('RX') ? 'rx' : '';
                const text = `${name} ${link.name} ${dh?.name} ${ph} ${df?.name} ${pf}`.toLowerCase();
                if (q && !text.includes(q)) continue;
                row = { key: `${c.id}:${s}`, sig: `${linkId}|${role}|${dh?.name}|${ph}|${endPatched(link, linkHere) ? 1 : 0}`, html: `<div class="row${endPatched(link, linkHere) ? ' pt' : ''}">${sw(s, c)}
                    <div class="s">${esc(name)} <span>${esc(link.name || '')}</span> <span class="role ${cls}">${esc(role)}</span>${endPatched(link, linkHere) ? ' <span class="badtag ok">✓ PATCHED</span>' : ''}</div>
                    <div class="here">Plug into <b>${esc(dh.name || ph || '—')}</b>${dh.name && ph ? ` · ${esc(ph)}` : ''}${converterText(link, c, myEnd) ? ` <span class="role">via ${esc(converterText(link, c, myEnd))}</span>` : ''}</div>
                    <div class="far">${esc(far)}: ${esc([df.name, pf].filter(Boolean).join(' · ') || '—')} (${esc(roleFar)})</div></div>` };
            } else if (bad.has(s)) {
                if (q && !`${name} bad`.toLowerCase().includes(q)) continue;
                row = { key: `${c.id}:${s}`, sig: 'bad', html: `<div class="row bad">${sw(s, c)}<div class="s">${esc(name)} <span class="badtag">BAD</span></div><div class="here">Do not use</div></div>` };
            } else {
                if (!showSpares || (q && !`${name} spare`.toLowerCase().includes(q))) continue;
                row = { key: `${c.id}:${s}`, sig: 'spare', html: `<div class="row spare">${sw(s, c)}<div class="s">${esc(name)}</div><div class="here">spare</div></div>` };
            }
            const changed = prevRows.has(row.key) && prevRows.get(row.key) !== row.sig;
            seen.set(row.key, row.sig);
            rows.push(changed ? row.html.replace('class="row', 'class="flash row') : row.html);
        }
        if (!rows.length && q) continue;
        const mode = [MODES[c.mode], c.grade].filter(Boolean).join(' ');
        html += `<section class="cable"><div class="ch"><b>${esc(c.name || cableTitle(c))}</b> → ${esc(far)}
            <div>${esc([cableTitle(c), connectorText(c), mode, lengthText(c)].filter(Boolean).join(' · '))}</div></div>
            ${rows.join('') || '<div class="row spare"><div></div><div class="here">Nothing patched on this cable yet.</div></div>'}</section>`;
    }
    for (const [k, v] of seen) prevRows.set(k, v);
    if (!locs.length) html = '<div class="empty">No locations in this show yet.</div>';
    else if (!cables.length) html = `<div class="empty">No fiber lands at ${esc(loc(here))}.</div>`;
    else if (!html) html = '<div class="empty">Nothing matches.</div>';
    $('#list').innerHTML = html;
}

$('#locs').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    here = b.dataset.id; localSet('ofp.view.loc', here);
    prevRows = new Map();
    render(); window.scrollTo(0, 0);
};
$('#spares').onchange = () => project && render();

function tick() {
    if (!lastUpdate || document.hidden) return;      // nobody is looking: leave it
    const s = Math.round((Date.now() - lastUpdate) / 1000);
    const t = s < 5 ? 'live · just updated' : s < 60 ? `live · ${s}s ago` : `live · ${Math.round(s / 60)} min ago`;
    const el = $('#ago');
    if (el.textContent !== t) el.textContent = t;
}
setInterval(tick, 1000);
document.addEventListener('visibilitychange', tick);

function listen() {
    const es = new EventSource('/events');
    es.onopen = () => { $('#dot').classList.add('on'); load(); };
    es.onerror = () => { $('#dot').classList.remove('on'); $('#ago').textContent = 'reconnecting…'; };
    es.onmessage = ev => {
        const m = JSON.parse(ev.data);
        if (m.type === 'active' || (m.type === 'project' && project && m.id === project.id)) load();
    };
}
listen();
