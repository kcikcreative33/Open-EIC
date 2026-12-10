// Patch mode on a phone: one fiber patch at a time, big buttons. Marking a
// patch or typing its input signal / output destination saves straight to
// the planner, and the planner's changes show up here live.
import { autoAssign, patchOrder, inputEnd, linkEndAtCableEnd, connectorAt, converterText, strandName, strandSwatch, strandRole,
    channelTypeOf, cableTitle, lengthText, esc } from './shared.js';

const $ = s => document.querySelector(s);
let project = null, result = null, list = [], at = 0, curId = localStorage.getItem('ofp.patch.ch') || '';

async function load() {
    const res = await fetch('/api/active', { cache: 'no-store' });
    project = await res.json();
    if (!project) { $('#card').innerHTML = '<div class="empty">No show is open on the planner yet.</div>'; return; }
    result = autoAssign(project);
    list = patchOrder(project, result);
    const i = list.findIndex(ch => ch.id === curId);
    if (i >= 0) at = i;
    else { const first = list.findIndex(ch => !ch.patched); at = first < 0 ? 0 : first; }
    draw();
}

const sw = (n, c) => {
    const s = strandSwatch(n, c);
    return `<i style="background:${s.tracer ? `linear-gradient(135deg, ${s.base} 0 38%, ${s.tracer} 38% 62%, ${s.base} 62%)` : s.base}"></i>`;
};
const locName = id => ((project.locations || []).find(l => l.id === id) || {}).name || '?';

function draw() {
    $('#show').textContent = project.name || 'Fiber';
    document.title = `${project.name || 'Fiber'} · patch mode`;
    if (!list.length) {
        $('#card').innerHTML = '<div class="empty">Nothing to patch yet.</div>';
        ['#back', '#skip', '#go'].forEach(s => { $(s).disabled = true; });
        $('#count').textContent = ''; $('#jump').innerHTML = '';
        return;
    }
    at = Math.max(0, Math.min(at, list.length - 1));
    const ch = list[at]; curId = ch.id; localStorage.setItem('ofp.patch.ch', curId);
    const asg = result.assignments[ch.id];
    const c = (project.cables || []).find(x => x.id === asg.cableId);
    const done = list.filter(x => x.patched).length;
    $('#count').textContent = `${at + 1} of ${list.length} · ${done} done`;
    $('#bar').style.width = `${(done / list.length) * 100}%`;
    $('#jump').innerHTML = list.map((x, i) => `<option value="${i}"${i === at ? ' selected' : ''}>${x.patched ? '✓ ' : ''}${i + 1}. ${esc(x.name || 'Channel')}</option>`).join('');
    const cabEnd = e => (linkEndAtCableEnd(asg, 'a') === e ? 'a' : 'b');
    const end = e => {
        const conv = converterText(ch, c, e);
        const [k, label, ph] = e === inputEnd(ch) ? ['patchIn', 'Input signal', 'e.g. Cam 1 ISO'] : ['patchOut', 'Output destination', 'e.g. LED wall SL'];
        return `<div class="end"><div class="loc">${esc(locName(cabEnd(e) === 'a' ? c.fromLoc : c.toLoc))}</div>
            <div class="dev">${esc((e === 'a' ? ch.aName : ch.bName) || '—')}</div>
            <div class="port">${esc((e === 'a' ? ch.aPort : ch.bPort) || ch.name || '')}</div>
            <div class="conn">Fiber end ${esc(connectorAt(c, cabEnd(e)) || '—')}${conv ? ` · converter ${esc(conv)}` : ''}</div>
            <div class="st">${asg.strands.map((s, i) => `<div>${sw(s, c)}${esc(strandName(s, c))}${asg.strands.length > 1 || ch.flow !== 'a2b' ? ` <em>${esc(strandRole(ch, i, e))}</em>` : ''}</div>`).join('')}</div>
            <label>${label}<input data-k="${k}" value="${esc(ch[k] || '')}" placeholder="${ph}" autocomplete="off" enterkeyhint="done"></label></div>`;
    };
    const way = ch.flow === 'a2b' ? '↓' : ch.flow === 'b2a' ? '↑' : '⇅';
    $('#card').innerHTML = `<div class="cab">${esc([c.name || cableTitle(c), cableTitle(c), lengthText(c)].filter(Boolean).join(' · '))}</div>
        <div class="nm">${esc(ch.name || 'Channel')}${ch.patched ? '<span class="done">✓ PATCHED</span>' : ''}</div>
        ${end('a')}<div class="way"><b>${way}</b>${esc(channelTypeOf(ch.type).short)} · ${asg.strands.length} strand${asg.strands.length > 1 ? 's' : ''}</div>${end('b')}
        <div class="err" id="err"></div>`;
    $('#back').disabled = at === 0;
    $('#skip').disabled = at >= list.length - 1;
    $('#go').disabled = false;
    $('#go').textContent = ch.patched ? (at < list.length - 1 ? 'Next →' : 'Done') : 'Patched ✓';
}

async function send(ch, body) {
    try {
        const r = await fetch(`/api/projects/${encodeURIComponent(project.id)}/patch/${encodeURIComponent(ch.id)}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
    } catch (e) { const el = $('#err'); if (el) el.textContent = `Not saved: ${e.message}`; }
}

$('#back').onclick = () => { at--; draw(); };
$('#skip').onclick = () => { at++; draw(); };
$('#go').onclick = async () => {
    const ch = list[at];
    if (!ch.patched) { ch.patched = true; send(ch, { patched: true }); if (navigator.vibrate) navigator.vibrate(30); }
    if (at < list.length - 1) at++;
    draw();
};
$('#jump').onchange = e => { at = +e.target.value; draw(); };
let typing = null;
$('#card').addEventListener('input', e => {
    const k = e.target.dataset.k; if (!k) return;
    const ch = list[at]; ch[k] = e.target.value;
    clearTimeout(typing); typing = setTimeout(() => send(ch, { [k]: e.target.value }), 500);
});
$('#card').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });

function listen() {
    const es = new EventSource('/events');
    es.onopen = () => { $('#dot').classList.add('on'); load(); };
    es.onerror = () => { $('#dot').classList.remove('on'); };
    es.onmessage = ev => {
        const m = JSON.parse(ev.data);
        // don't redraw under a thumb that's typing
        if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
        if (m.type === 'active' || (m.type === 'project' && project && m.id === project.id)) load();
    };
}
listen();
