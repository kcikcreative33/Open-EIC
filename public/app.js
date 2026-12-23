// Open EIC - the editor.
import {
    applyPatch, inputEnd, endPatched, patchKey, joinedEnd, SHEET_SIZES, sheetOf, patchSignal, pickStrands, signalFits, signalRole,
    CABLE_KINDS, CONNECTORS, MODES, GRADES, CHANNEL_TYPES, FLOWS, kindOf, channelTypeOf,
    autoAssign, migrateToChannels, connectorAt, endLocation, strandName, swatchHTML, cableTitle, connectorText, esc, emptyProject,
} from './shared.js';
import { renderDiagram, renderStrandMap, drawFans, sizeSignals } from './render.js';
import { mountPatch } from './patchui.js';
import { renderPlan } from './plan.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const uid = () => Math.random().toString(36).slice(2, 10);
const clientId = uid();

let project = null;
let result = { assignments: {}, problems: [], usage: {} };
let tab = window.EIC_START_TAB || 'plan';   // the node graph is the main screen; the paperwork is one button away

function localGet(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } }
function localSet(k, v) { try { localStorage.setItem(k, v); } catch { /* private window */ } }

// ---- server -------------------------------------------------------------
// The activity log: undo, redo and errors in this browser go to the server's
// log, under whoever is signed in, so a problem can be traced afterwards.
function clientLog(type, summary, extra = {}) {
    if (location.pathname.startsWith('/tutorial')) return;   // the tutorial is a film, not a show
    try {
        fetch('/api/client-log', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-Client-Id': clientId },
            body: JSON.stringify({ type, summary, show: project ? project.id : null, version: (document.querySelector('#ver')?.textContent || '').trim(), ...extra }) }).catch(() => {});
    } catch { /* never let the log break the app */ }
}
let errCount = 0;
window.addEventListener('error', e => { if (errCount++ < 20) clientLog('error', `${e.message} (${String(e.filename || '').split('/').pop()}:${e.lineno})`, { stack: e.error && e.error.stack }); });
window.addEventListener('unhandledrejection', e => { if (errCount++ < 20) clientLog('error', `Unhandled: ${e.reason && e.reason.message || e.reason}`, { stack: e.reason && e.reason.stack }); });
async function api(method, url, body) {
    const res = await fetch(url, {
        method, headers: { 'Content-Type': 'application/json', 'X-Client-Id': clientId },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data;
}

// ---- saving and undo ------------------------------------------------------
// Every change saves itself a moment later; the menu bar says when it's done.
let saveTimer = null, saving = false, dirty = false;
function changed() {
    recompute();
    remember();
    renderAll();
    dirty = true; saveState();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 250);
}
async function save() {
    clearTimeout(saveTimer); saveTimer = null;
    if (!project) return;
    if (saving) { saveTimer = setTimeout(save, 150); return; }
    saving = true; dirty = false; saveState();
    try {
        const r = await api('PUT', `/api/projects/${project.id}`, project);
        project.rev = r.rev;
        saving = false; saveState();
    } catch (e) { saving = false; dirty = true; saveState(e.message); toast(`Not saved: ${e.message}`); clientLog('save-failed', e.message); }
}
function saveState(err) {
    const el = $('#save-state');
    if (!el) return;
    const busy = dirty || saving;
    el.textContent = err ? 'Not saved' : busy ? 'Saving…' : 'Saved';
    el.className = err ? 'err' : busy ? 'busy' : 'ok';
    el.title = err ? `Not saved: ${err}. Press ⌘S to try again.` : busy ? 'Saving your changes…' : 'Every change saves itself. ⌘S saves now.';
}
// Leaving the page with a save still waiting sends it right away.
window.addEventListener('pagehide', () => {
    if (!project || !saveTimer) return;
    fetch(`/api/projects/${project.id}`, { method: 'PUT', keepalive: true,
        headers: { 'Content-Type': 'application/json', 'X-Client-Id': clientId }, body: JSON.stringify(project) });
});

// Undo keeps snapshots of the show. Changes less than a moment apart (typing
// a name) undo together.
const HISTORY = 100, MERGE_MS = 800;
let past = [], future = [], lastSnap = null, lastPush = 0;
// A snapshot holds the node graph layout too (project.layout), so moving a box undoes like any other change.
const snap = () => { const { rev, ...rest } = project; return JSON.stringify(rest); };
function resetHistory() { past = []; future = []; lastSnap = project ? snap() : null; lastPush = 0; undoButtons(); }
function remember() {
    if (!project) return;
    const now = snap();
    if (now === lastSnap) return;
    const t = Date.now();
    if (lastSnap !== null && t - lastPush > MERGE_MS) {
        past.push(lastSnap);
        if (past.length > HISTORY) past.shift();
    }
    lastPush = t;
    lastSnap = now;
    future = [];
    undoButtons();
}
function restore(from, to, what) {
    if (!project || !from.length) { clientLog(what, `Nothing to ${what} (history ${past.length} back, ${future.length} forward)`); return toast(`Nothing to ${what}.`); }
    clientLog(what, `${what} (${past.length} back, ${future.length} forward before it)`);
    closePop(); closeModal();
    to.push(lastSnap);
    const { id, rev } = project;
    project = { ...JSON.parse(from.pop()), id, rev };
    recompute();
    lastSnap = snap(); lastPush = 0;
    renderAll(); undoButtons();
    dirty = true; saveState(); save();
}
const undo = () => restore(past, future, 'undo');
const redo = () => restore(future, past, 'redo');
function undoButtons() {
    const u = $('#btn-undo'), r = $('#btn-redo');
    if (u) u.disabled = !past.length;
    if (r) r.disabled = !future.length;
}

function toast(msg) {
    const t = $('#toast');
    t.classList.remove('has-undo'); t.textContent = msg; t.style.display = 'block';
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.style.display = 'none'; }, 3200);
}
// A message with a big UNDO beside it, kept on screen for ten seconds.
function toastUndo(msg) {
    const t = $('#toast');
    t.innerHTML = `<span class="tu-msg"></span><button type="button" class="tu-btn">UNDO</button>`;
    t.querySelector('.tu-msg').textContent = msg;
    t.classList.add('has-undo');
    t.querySelector('.tu-btn').onclick = () => { t.style.display = 'none'; t.classList.remove('has-undo'); undo(); };
    t.style.display = 'flex';
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.style.display = 'none'; t.classList.remove('has-undo'); }, 10000);
}

// Works out the strands and writes them back onto each channel, so a
// channel keeps its strands from then on and only moves when it must.
function recompute() {
    if (!project) return;
    for (const k of ['locations', 'cables', 'channels']) project[k] = project[k] || [];
    result = autoAssign(project);
    for (const ch of project.channels) {
        const a = result.assignments[ch.id];
        ch.assigned = a ? [...a.strands] : [];
        if (a && a.moved) toast(`${ch.name || 'A channel'} moved to strands ${a.strands.join(', ')}.`);
    }
}

async function refreshShowList() {
    const list = await api('GET', '/api/projects').catch(() => null);
    if (!list) return;
    const sel = $('#project-select');
    sel.innerHTML = list.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    if (project && list.some(p => p.id === project.id)) sel.value = project.id;
}
let follower = false;
async function loadProjects(selectId) {
    const list = await api('GET', '/api/projects');
    if (!list.length) {
        const p = await api('POST', '/api/projects', { name: 'Untitled show', project: emptyProject('Untitled show') });
        return loadProjects(p.id);
    }
    const info = await api('GET', '/api/info');
    // crew follow the show the admin has open, and can't switch, add or delete shows
    follower = info.role === 'crew';
    const id = (follower ? info.activeId : selectId || info.activeId) || list[0].id;
    const sel = $('#project-select');
    sel.innerHTML = list.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    sel.value = id;
    sel.disabled = follower;
    if (follower) sel.title = 'The admin chooses which show is open';
    for (const b of ['#btn-new', '#btn-import', '#btn-delete']) { const el = $(b); if (el) el.style.display = follower ? 'none' : ''; }
    await openProject(id);
}

async function openProject(id) {
    project = await api('GET', `/api/projects/${id}`);
    if (!follower) await api('POST', '/api/active', { id });
    const migrated = migrateToChannels(project);
    for (const ch of project.channels || []) if (ch.patched) applyPatch(ch, {});
    recompute();
    resetHistory();
    chatLoad();
    renderAll();
    saveState();
    if (migrated) { save(); toast('This show was converted to channels: each link is now a channel on its fiber.'); }
}

// ---- helpers shared by the forms ------------------------------------------
const locName = id => (project.locations.find(l => l.id === id) || {}).name || '—';
const locOptions = (sel, blank = '— location —') =>
    `<option value="">${esc(blank)}</option>` + project.locations.map(l =>
        `<option value="${esc(l.id)}"${l.id === sel ? ' selected' : ''}>${esc(l.name || 'Unnamed')}</option>`).join('');

// ---- main view -------------------------------------------------------------
function renderView() {
    document.body.classList.toggle('planmode', tab === 'plan');
    setTimeout(() => { if (pop) { const id = pop.dataset.ch; if (id) $$(`#view [data-ch="${CSS.escape(id)}"]`).forEach(el => el.classList.add('picked')); } }, 0);
    const v = $('#view');
    if (tab === 'diagram') {
        const onlyConn = localGet('ofp.onlyConnected', '0') === '1';
        v.innerHTML = `<label class="dg-opts noprint"><span><input type="checkbox" id="only-conn"${onlyConn ? ' checked' : ''}> Show only connected</span><span style="color:#909090">Off: every strand of every fiber shows, and a free one can be clicked to add a channel there.</span></label>`
            + (project.channels.length ? '<p class="draw-hint noprint">Click a strand or port to move it, mark it bad or add a barrel there; a fiber\'s label to edit or renumber it, a device to change it. Drag one channel onto another to swap. Right-click a channel for swap, bad, patch and barrel fibers.</p>' : '')
            + renderDiagram(project, result, { all: !onlyConn });
        $('#only-conn').onchange = e => { localSet('ofp.onlyConnected', e.target.checked ? '1' : '0'); renderView(); };
        requestAnimationFrame(() => drawFans(v));
    }
    else if (tab === 'map') v.innerHTML = renderStrandMap(project, result, { editable: true });
    else if (tab === 'plan') {
        renderPlan(v, { project, result, hooks: {
            redraw: () => renderView(),
            moved: () => { lastPush = 0; changed(); lastPush = 0; },   // a box dragged on the node graph: its own undo step
            toast,
            usage: id => (result.usage || {})[id] || {},
            strands: (id, x, y, cableId) => strandPicker(id, x, y, cableId),
            fiber: (id, x, y) => fiberMenu(id, x, y),
            device: id => deviceBoxClick(id),
            // shift-clicked in and out ends, typed as 'Robo >' (flows from the first end picked to the
            // second) or 'Robo <' (the other way): both named, and the flow set to match
            signalPair: (picks, name, dir) => {
                const ends = picks.map(p => { const [id, le] = p.split('|'); return { ch: project.channels.find(x => x.id === id), le }; }).filter(x => x.ch);
                if (!ends.length) return;
                const [from, to] = dir === '<' ? [ends[1], ends[0]] : [ends[0], ends[1]];
                if (dir) for (const [x, src] of [[from, true], [to, false]]) {
                    if (!x || (x.ch.flow !== 'a2b' && x.ch.flow !== 'b2a')) continue;
                    // the picked end is where the signal comes in (from) or goes out (to)
                    const inEnd = src ? x.le : (x.le === 'a' ? 'b' : 'a');
                    if (inputEnd(x.ch) !== inEnd) swapFlowKeepLabels(x.ch);
                    x.ch.flowShow = true;
                }
                for (const x of ends) applyPatch(x.ch, { [x.le === inputEnd(x.ch) ? 'patchIn' : 'patchOut']: name });
                changed();
                toast(dir ? `${name}: ${dir === '>' ? 'flows from the first end you picked to the second' : 'flows from the second end you picked to the first'}` : `${name} on both ends`);
            },
            setSignal: (id, end, value) => { const ch = project.channels.find(x => x.id === id); if (!ch) return; applyPatch(ch, { [end === inputEnd(ch) ? 'patchIn' : 'patchOut']: value }); changed(); },
            setPort: (id, end, value) => { const ch = project.channels.find(x => x.id === id); if (!ch) return; applyPatch(ch, { [end === 'a' ? 'aPort' : 'bPort']: value }); changed(); },
            move: (id, cableId, start) => moveChannel(id, cableId, start),
            addSignal: at => quickChannelForm(at),
            addAtLoc: loc => locSignalsForm(loc),
            route: (src, target, via) => routeSignal(src, target, via),
            locName: id => locName(id),
            addFiber: n => { localSet('ofp.fiberKind', 'tac'); localSet('ofp.fiberStrands', String(n)); fiberQuickForm(); },
            locations: () => locationsForm(!project.locations.length),
            fibers: () => fibersForm(),
            showInfo: () => showInfoForm(),
            undo: () => undo(), redo: () => redo(),
            issues: () => showTab('issues'),
        } });
    }
    else {
        v.innerHTML = `<div class="issues">${result.problems.length ? result.problems.map(pr => {
            const l = project.channels.find(x => x.id === pr.linkId);
            return `<div class="card ${pr.level === 'warn' ? 'warn' : 'err'}" data-edit-ch="${esc(pr.linkId)}">
                <div class="top"><span class="name">${esc(l ? l.name : 'Channel')}</span></div>
                <div class="msg ${pr.level === 'warn' ? 'warn' : 'err'}">${esc(pr.msg)}</div></div>`;
        }).join('') : '<div class="empty">No issues. Every channel has its strands.</div>'}</div>`;
    }
    // the page bar is hidden on the node graph, and building it means drawing every sheet of
    // the paperwork just to read their titles: only do that when it can be seen
    if (tab !== 'plan') renderSide();
}

function renderAll() {
    if (!project) return;
    const sel = $('#project-select');
    const opt = sel.querySelector(`option[value="${CSS.escape(project.id)}"]`);
    if (opt) opt.textContent = project.name || 'Untitled';
    renderView();
}

// ---- modal -----------------------------------------------------------------
let modalSave = null;
function openModal(title, html, onSave, wire) {
    $('#modal-back .modal').classList.remove('wide', 'tall'); $('#modal-ok').textContent = 'Save';
    $('#modal-title').textContent = title;
    // a fresh body each time, so a form's click handlers never outlive it
    const old = $('#modal-body'), body = old.cloneNode(false);
    old.replaceWith(body);
    body.innerHTML = html;
    modalSave = onSave;
    $('#modal-back').classList.add('open');
    if (wire) wire($('#modal-body'));
    const first = $('#modal-body input, #modal-body select');
    if (first) first.focus();
}
function closeModal() {
    $('#modal-back').classList.remove('open'); modalSave = null; $('#modal-cancel').hidden = false;
    $('#modal-back .modal').classList.remove('wide', 'tall'); $('#modal-ok').textContent = 'Save';
}
$('#modal-cancel').onclick = closeModal;
$('#modal-ok').onclick = async () => {
    const fn = modalSave;
    if (!fn) return closeModal();
    const r = await fn($('#modal-body'));
    if (r !== false && modalSave === fn) closeModal();
};
$('#modal-back').addEventListener('keydown', e => {
    if (e.key === 'Escape') closeModal();
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') $('#modal-ok').click();
});

const opt = (v, label, sel) => `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(label)}</option>`;
const val = (root, name) => root.querySelector(`[name="${name}"]`).value.trim();

function cableForm(c, preset) {
    const isNew = !c;
    c = c || { kind: 'tac', strands: 12, mode: 'SM', grade: 'OS2', unit: 'ft', length: '', connA: 'LC duplex', connB: '', bad: [],
        fromLoc: project.locations[0]?.id || '', toLoc: project.locations[1]?.id || '', ...(preset || {}) };
    const bad = new Set((c.bad || []).map(Number));
    // A connector is picked from the full list; "Other…" opens a box to type one.
    const connField = (name, value, blank) => {
        const known = !value || CONNECTORS.includes(value);
        return `<select data-conn="${name}">${blank ? opt('', blank, value) : ''}
              ${CONNECTORS.map(x => opt(x, x, value)).join('')}
              <option value="__other"${known ? '' : ' selected'}>Other…</option></select>
            <input type="text" name="${name}" value="${esc(value || '')}" placeholder="Type the connector" style="${known ? 'display:none' : ''}">`;
    };
    const html = `
      ${c.auto ? `<label class="f full check"><input type="checkbox" name="autoSize"${c.autoSize === false ? '' : ' checked'}> <span>Set the strand count and end connectors from the runs (added for the runs between these locations)</span></label>` : ''}
      <label class="f"><span>Type</span><select name="kind">${CABLE_KINDS.map(k => opt(k.id, k.label, c.kind)).join('')}</select></label>
      <label class="f"><span>Strands</span><select data-strands></select><input type="number" name="strands" min="1" max="864" value="${c.strands}" placeholder="Type a count" style="display:none"></label>
      <label class="f"><span>Mode</span><div class="seg" data-seg="mode">${Object.entries(MODES).map(([k, v]) => `<button type="button" class="btn${c.mode === k ? ' on' : ''}" data-v="${k}">${v}</button>`).join('')}</div><input type="hidden" name="mode" value="${c.mode}"></label>
      <label class="f"><span>Grade</span><select name="grade"></select></label>
      <label class="f"><span>Length</span><input type="number" name="length" min="0" step="any" value="${esc(c.length)}" placeholder="500"></label>
      <label class="f"><span>Unit</span><select name="unit">${opt('ft', 'feet', c.unit)}${opt('m', 'meters', c.unit)}</select></label>
      <label class="f"><span>End A connector</span>${connField('connA', c.connA || kindOf(c.kind).ends || 'LC duplex', '')}</label>
      <label class="f"><span>End B connector</span>${connField('connB', c.connB || '', 'Same as end A')}</label>
      <label class="f"><span>End A location</span><select name="fromLoc">${locOptions(c.fromLoc)}</select></label>
      <label class="f"><span>End B location</span><select name="toLoc">${locOptions(c.toLoc)}</select></label>
      <label class="f"><span>Strand labels</span><select name="labels">${opt('colors', 'Colours (1 Blue, 2 Orange…)', c.labels || 'colors')}${opt('numbers', 'Numbers only', c.labels)}${opt('subunits', '12-strand sub-units (Orange unit · 2 Orange)', c.subunits ? 'subunits' : '')}</select></label>
      <label class="f"><span>Notes</span><input type="text" name="notes" value="${esc(c.notes || '')}" placeholder="Jacket colour, reel #…"></label>
      <div class="full"><div class="sd-l" style="margin-bottom:4px">Bad strands - click to mark</div><div class="strand-grid" id="bad-grid"></div></div>
`;
    const wire = root => {
        const kindSel = root.querySelector('[name=kind]'), strandsIn = root.querySelector('[name=strands]');
        const gradeSel = root.querySelector('[name=grade]'), modeIn = root.querySelector('[name=mode]');
        const countSel = root.querySelector('[data-strands]');
        const fillCounts = () => {
            const counts = kindOf(kindSel.value).counts;
            const cur = parseInt(strandsIn.value, 10);
            const known = counts.includes(cur);
            countSel.innerHTML = counts.map(n => opt(n, `${n} strand${n > 1 ? 's' : ''}`, cur)).join('')
                + `<option value="__other"${known ? '' : ' selected'}>Other…</option>`;
            strandsIn.style.display = known ? 'none' : '';
        };
        countSel.onchange = () => {
            if (countSel.value === '__other') { strandsIn.style.display = ''; strandsIn.focus(); }
            else { strandsIn.value = countSel.value; strandsIn.style.display = 'none'; }
            drawBad();
        };
        const fillGrades = () => { gradeSel.innerHTML = opt('', '—', '') + GRADES[modeIn.value].map(g => opt(g, g, c.grade)).join(''); if (!GRADES[modeIn.value].includes(gradeSel.value)) gradeSel.value = GRADES[modeIn.value][0]; };
        const drawBad = () => {
            const n = Math.max(1, Math.min(864, parseInt(strandsIn.value, 10) || 1));
            const fake = { labels: root.querySelector('[name=labels]').value, subunits: root.querySelector('[name=labels]').value === 'subunits' };
            $('#bad-grid').innerHTML = Array.from({ length: n }, (_, i) => i + 1).map(s =>
                `<button type="button" class="${bad.has(s) ? 'bad' : ''}" data-s="${s}">${swatchHTML(s, fake)}${esc(strandName(s, fake))}</button>`).join('');
        };
        const setConn = (name, v) => {
            const sel = root.querySelector(`[data-conn=${name}]`), box = root.querySelector(`[name=${name}]`);
            const known = [...sel.options].some(o => o.value === v && v !== '__other');
            sel.value = known ? v : '__other';
            box.value = v; box.style.display = known ? 'none' : '';
        };
        root.querySelectorAll('[data-conn]').forEach(sel => {
            sel.onchange = () => {
                const box = root.querySelector(`[name=${sel.dataset.conn}]`);
                if (sel.value === '__other') { box.value = ''; box.style.display = ''; box.focus(); }
                else { box.value = sel.value; box.style.display = 'none'; }
            };
        });
        kindSel.onchange = () => {
            const k = kindOf(kindSel.value);
            if (!k.counts.includes(parseInt(strandsIn.value, 10))) strandsIn.value = k.strands;
            if (k.ends) { setConn('connA', k.ends); setConn('connB', ''); }
            fillCounts(); drawBad();
        };
        root.querySelectorAll('[data-seg=mode] button').forEach(b => { b.onclick = () => {
            modeIn.value = b.dataset.v;
            root.querySelectorAll('[data-seg=mode] button').forEach(x => x.classList.toggle('on', x === b));
            fillGrades();
        }; });
        strandsIn.oninput = drawBad;
        root.querySelector('[name=labels]').onchange = drawBad;
        $('#bad-grid').onclick = e => {
            const b = e.target.closest('button[data-s]'); if (!b) return;
            const s = +b.dataset.s; bad.has(s) ? bad.delete(s) : bad.add(s); b.classList.toggle('bad');
        };
        fillCounts(); fillGrades(); drawBad();
    };
    openModal(isNew ? 'New fiber cable' : `Edit ${c.name || 'fiber'}`, html, root => {
        const strands = parseInt(val(root, 'strands'), 10);
        if (!(strands >= 1)) { toast('Give the cable a strand count.'); return false; }
        const fromLoc = val(root, 'fromLoc'), toLoc = val(root, 'toLoc');
        if (fromLoc && fromLoc === toLoc) { toast('A cable runs between two different locations.'); return false; }
        const labels = val(root, 'labels');
        const out = {
            ...c, id: c.id || uid(), kind: val(root, 'kind'), strands,
            mode: val(root, 'mode'), grade: val(root, 'grade'), length: val(root, 'length'), unit: val(root, 'unit'),
            connA: val(root, 'connA'), connB: val(root, 'connB'), fromLoc, toLoc, notes: val(root, 'notes'),
            labels: labels === 'numbers' ? 'numbers' : 'colors', subunits: labels === 'subunits',
            bad: [...bad].filter(s => s <= strands).sort((x, y) => x - y),
        };
        if (c.auto) out.autoSize = root.querySelector('[name=autoSize]').checked;
        if (!out.name) out.name = `${kindOf(out.kind).short} ${String.fromCharCode(65 + project.cables.length % 26)}`;
        const i = project.cables.findIndex(x => x.id === out.id);
        if (i >= 0) project.cables[i] = out; else project.cables.push(out);
        changed();
    }, wire);
}

// Barrels on a channel end: the connector on the barrel's out side (the
// fiber side is the fiber's own), or a coupling through to another channel.
function barrelOpts(v) {
    return opt('', 'None', v || '') + CONNECTORS.map(x => opt(x, `Barrel, out side ${x}`, v || '')).join('');
}
function joinOpts(ch, v) {
    const others = project.channels.filter(x => x !== ch);
    return opt('', 'None: ends here', v || '') + others.map(x => {
        const c = project.cables.find(k => k.id === x.cableId);
        return opt(x.id, `${x.name || 'Channel'} · on ${c ? c.name || cableTitle(c) : '?'}`, v || '');
    }).join('');
}
// Couple one channel end to another channel, both ways: the other channel
// takes this one at its end at the same place. Clearing one clears both.
function setJoin(ch, le, id) {
    const k = le === 'a' ? 'aJoin' : 'bJoin';
    const old = ch[k] && project.channels.find(x => x.id === ch[k]);
    if (old) for (const e of ['aJoin', 'bJoin']) if (old[e] === ch.id) delete old[e];
    if (!id) { delete ch[k]; return; }
    ch[k] = id;
    const other = project.channels.find(x => x.id === id);
    if (!other) return;
    for (const e of ['aJoin', 'bJoin']) if (other[e] && other[e] !== ch.id) { /* keep its other end */ }
    const r = autoAssign(project);
    const here = endLocation(project, r, ch, le);
    const end = ['a', 'b'].find(e => endLocation(project, r, other, e) === here) || 'a';
    const ok = end === 'a' ? 'aJoin' : 'bJoin';
    const prev = other[ok] && project.channels.find(x => x.id === other[ok]);
    if (prev && prev !== ch) for (const e of ['aJoin', 'bJoin']) if (prev[e] === other.id) delete prev[e];
    other[ok] = ch.id;
}

// A barreled line is one line: removing any leg removes every leg it runs
// on through (and the runs they came from). Returns how many legs went.
function removeChain(ch) {
    const chain = new Set([ch]);
    for (const x of chain) for (const k of ['aJoin', 'bJoin']) {
        const o = x[k] && project.channels.find(v => v.id === x[k]);
        if (o) chain.add(o);
    }
    project.channels = project.channels.filter(v => !chain.has(v));
    const gone = new Set([...chain].map(x => x.id));
    project.channels.forEach(x => { if (gone.has(x.aJoin)) delete x.aJoin; if (gone.has(x.bJoin)) delete x.bJoin; });
    return chain.size;
}

// "Add a barrel here", right on the sheet: each end of a channel, a barrel
// (its out-side connector) and/or a coupling through to another channel there.
function barrelRows(ch) {
    if (!result.assignments[ch.id]) return '';
    return `<div class="pop-bar"><div class="pop-bar-h">⊂⊃ Barrels</div>${['a', 'b'].map(le => {
        const loc = endLocation(project, result, ch, le);
        const others = project.channels.filter(x => x !== ch && result.assignments[x.id] && ['a', 'b'].some(e => endLocation(project, result, x, e) === loc));
        return `<div class="pop-row"><label>${esc(locName(loc))}</label>
            <select data-bar="${le}"${ch[le + 'Join'] ? ' disabled title="Coupled through: the barrel joins the two fibers"' : ''}>${opt('', 'No barrel', ch[le + 'Barrel'] || '')}${CONNECTORS.map(x => opt(x, `Barrel, out ${x}`, ch[le + 'Barrel'] || '')).join('')}</select>
            <select data-join="${le}">${opt('', 'Ends here', ch[le + 'Join'] || '')}${others.map(x => opt(x.id, `Through to ${x.name || 'channel'}`, ch[le + 'Join'] || '')).join('')}</select></div>`;
    }).join('')}</div>`;
}
function wireBarrelRows(root, ch, again) {
    root.querySelectorAll('[data-bar]').forEach(sel => { sel.onchange = () => { const k = sel.dataset.bar + 'Barrel'; if (sel.value) ch[k] = sel.value; else delete ch[k]; changed(); again(); }; });
    root.querySelectorAll('[data-join]').forEach(sel => { sel.onchange = () => { setJoin(ch, sel.dataset.join, sel.value); changed(); again(); }; });
}

// A channel: its type (which sets the strand count and how they run), the
// fiber it rides, and what it plugs into at each end of that fiber. Its
// strands are the first free ones on the fiber, picked when it is saved.
// The new-channel form: big buttons for a touchscreen, a few kinds of line.
// ("More options…" opens the full form.)
const QUICK = [
    { id: 'sdi-tx', label: 'SDI TX', type: 'sdi', strands: 1, flow: 'a2b', sub: end => `${end[0]} → ${end[1]}` },
    { id: 'sdi-rx', label: 'SDI RX', type: 'sdi', strands: 1, flow: 'b2a', sub: end => `${end[1]} → ${end[0]}` },
    { id: 'net', label: 'Network', type: 'sfp-bidi', strands: 1, flow: 'bidi', ab: true, sub: () => 'BiDi A / B · 1 strand' },
    { id: 'net-duplex', label: 'Network Duplex', type: 'network', strands: 2, flow: 'duplex', sub: () => 'TX / RX pair · 2 strands' },
    { id: 'audio', label: 'Audio', type: 'audio', strands: 1, flow: 'bidi', ab: true, sub: () => 'A / B · 1 strand' },
    { id: 'camera', label: 'Camera SHED', type: 'camera', strands: 2, flow: 'straight', sub: () => 'A to A, B to B · 2 strands' },
    { id: 'oc-duo', label: 'opticalCON DUO', type: 'opticalcon-duo', strands: 2, flow: 'duplex', sub: () => 'TX / RX pair · 2 strands' },
    { id: 'oc-quad', label: 'opticalCON QUAD', type: 'opticalcon-quad', strands: 4, flow: 'duplex', sub: () => '2 TX / RX pairs · 4 strands' },
    { id: 'led-bidi', label: 'LED BiDi', type: 'led-bidi', strands: 1, flow: 'bidi', ab: true, sub: () => 'BiDi A / B · 1 strand' },
    { id: 'led-duplex', label: 'LED Duplex', type: 'led', strands: 2, flow: 'duplex', sub: () => 'TX / RX pair · 2 strands' },
];
function quickChannelForm(at) {
    if (project.locations.length < 2) return toast('Add two locations first.');
    const atCable = at && project.cables.find(c => c.id === at.cableId);
    const st = {
        kind: localGet('ofp.quickKind', 'sdi-tx'),
        from: atCable ? atCable.fromLoc : project.locations[0].id,
        to: atCable ? atCable.toLoc : project.locations[1].id,
        via: [], aIsA: true, count: 1, adding: -1,
    };
    const kind = () => QUICK.find(k => k.id === st.kind) || QUICK[0];
    const stops = () => [st.from, ...st.via, st.to];
    const between = (p, q) => project.cables.filter(c => (c.fromLoc === p && c.toLoc === q) || (c.fromLoc === q && c.toLoc === p));
    // The fiber each leg rides: the one clicked on, else the first between
    // the two places with room, else a new TAC 24 is added for it.
    const plan = (proj, n) => {
        const legs = [], s = stops();
        for (let k = 0; k + 1 < s.length; k++) {
            const [p, q] = [s[k], s[k + 1]];
            const list = between(p, q);
            const room = c => { const used = Object.keys((autoAssign(proj).usage || {})[c.id] || {}).length + (c.bad || []).length; return c.strands - used >= n * kind().strands; };
            const c = (atCable && list.includes(atCable) && atCable) || list.find(room) || list[0] || null;
            legs.push({ p, q, c });
        }
        return legs;
    };
    const locBtns = (which, sel, skip = []) => project.locations.filter(l => !skip.includes(l.id)).map(l =>
        `<button type="button" class="qk-btn loc${l.id === sel ? ' on' : ''}" data-${which}="${esc(l.id)}"><b>${esc(l.name)}</b></button>`).join('');
    const html = `<div class="full qk">
        <div class="qk-h">What is it?</div><div class="qk-row qk-kinds" id="qk-kinds"></div>
        <div class="qk-route" id="qk-route"></div>
        <div class="qk-row" id="qk-ab"></div>
        <div class="qk-ends">
          <div><div class="qk-h" id="qk-la"></div><input type="text" name="aPort" placeholder="Port (blank: next free, e.g. TX 1)"><input type="text" name="aSig" placeholder="Signal, e.g. SW DA 23 (M/E 3)"></div>
          <div><div class="qk-h" id="qk-lb"></div><input type="text" name="bPort" placeholder="Port (blank: next free, e.g. RX 1)"><input type="text" name="bSig" placeholder="Signal, e.g. Multiview for Lighting"></div>
        </div>
        <div class="qk-ends">
          <div><div class="qk-h">Name (optional)</div><input type="text" name="name" placeholder="e.g. Cam 1, Program return"></div>
          <div><div class="qk-h">How many</div><div class="qk-count"><button type="button" class="qk-btn" data-n="-1">−</button><b id="qk-n">1</b><button type="button" class="qk-btn" data-n="1">+</button></div></div>
        </div>
        <p class="hint" id="qk-next"></p>
        <button type="button" class="btn btn-sm" id="qk-more">More options…</button>
      </div>`;
    const draw = root => {
        const k = kind(), F = locName(st.from), T = locName(st.to);
        root.querySelector('#qk-kinds').innerHTML = QUICK.map(q => `<button type="button" class="qk-btn big${q.id === st.kind ? ' on' : ''}" data-kind="${q.id}"><b>${esc(q.label)}</b><span>${esc(q.sub([F, T]))}</span></button>`).join('');
        const vias = st.via.map((v, i) => `<div class="qk-via"><span class="qk-bar">⊂⊃</span><b>${esc(locName(v))}</b><button type="button" class="qk-x" data-unvia="${i}" title="Remove this barrel">✕</button></div>`).join('');
        root.querySelector('#qk-route').innerHTML = `
            <div class="qk-side from"><div class="qk-h">From</div><div class="qk-row">${locBtns('from', st.from, [st.to, ...st.via])}</div></div>
            <div class="qk-mid"><div class="qk-h">Via</div>${vias}
              ${st.adding >= 0 ? `<div class="qk-row qk-pick">${locBtns('via', '', stops())}</div>` : ''}
              <button type="button" class="qk-btn plus" data-addvia="1" title="Add a via point: a barrel at another location"><b>+</b><span>via / barrel</span></button></div>
            <div class="qk-side to"><div class="qk-h">To</div><div class="qk-row">${locBtns('to', st.to, [st.from, ...st.via])}</div></div>`;
        root.querySelector('#qk-ab').innerHTML = k.ab ? `<button type="button" class="qk-btn${st.aIsA ? ' on' : ''}" data-ab="1"><b>A at ${esc(F)}</b><span>B at ${esc(T)}</span></button><button type="button" class="qk-btn${!st.aIsA ? ' on' : ''}" data-ab="0"><b>B at ${esc(F)}</b><span>A at ${esc(T)}</span></button>` : '';
        root.querySelector('#qk-la').textContent = `At ${F}`;
        root.querySelector('#qk-lb').textContent = `At ${T}`;
        root.querySelector('#qk-n').textContent = st.count;
        const legs = plan(project, st.count);
        root.querySelector('#qk-next').textContent = legs.map(l => `${l.c ? l.c.name || cableTitle(l.c) : `${locName(l.p)} → ${locName(l.q)}: a new TAC 24 is added`}`).join('  ⊂⊃  ')
            + (st.count > 1 ? ` · ${st.count} of them` : '');
    };
    const wire = root => {
        draw(root);
        root.addEventListener('click', e => {
            const b = e.target.closest('button'); if (!b) return;
            const d = b.dataset;
            if (d.kind) { st.kind = d.kind; localSet('ofp.quickKind', st.kind); }
            else if (d.from) { st.from = d.from; st.via = st.via.filter(v => v !== d.from); }
            else if (d.to) { st.to = d.to; st.via = st.via.filter(v => v !== d.to); }
            else if (d.addvia) st.adding = st.adding >= 0 ? -1 : st.via.length;
            else if (d.via) { st.via.push(d.via); st.adding = -1; }
            else if (d.unvia) st.via.splice(+d.unvia, 1);
            else if (d.ab) st.aIsA = d.ab === '1';
            else if (d.n) st.count = Math.max(1, Math.min(48, st.count + +d.n));
            else if (b.id === 'qk-more') { closeModal(); return channelForm(null, at, true); }
            else return;
            draw(root);
        });
    };
    openModal('Add signal', html, root => {
        const k = kind();
        if (st.from === st.to) { toast('Pick two different places.'); return false; }
        const name = val(root, 'name');
        // Blank boxes fill themselves: the device is the place ("TRUCK"), the
        // port the next free one of its kind there ("RX 3").
        const sideF0 = st.aIsA ? 'A' : 'B', sideT0 = st.aIsA ? 'B' : 'A';
        const prefix = { 'sdi-tx': ['TX', 'RX'], 'sdi-rx': ['RX', 'TX'], net: [`NET ${sideF0}`, `NET ${sideT0}`], audio: [`AUDIO ${sideF0}`, `AUDIO ${sideT0}`], camera: ['SHED', 'SHED'], 'oc-duo': ['DUO', 'DUO'], 'oc-quad': ['QUAD', 'QUAD'], 'led-bidi': ['OPT', 'OPT'], 'led-duplex': ['OPT', 'OPT'], 'net-duplex': ['NET', 'NET'] }[k.id];
        const nextPort = (loc, devName, pre) => {
            let n = 0;
            const r = autoAssign(project);
            for (const x of project.channels) for (const e of ['a', 'b']) {
                if (endLocation(project, r, x, e) !== loc || String(x[e + 'Name'] || '').toLowerCase() !== devName.toLowerCase()) continue;
                const m = String(x[e + 'Port'] || '').match(new RegExp(`^${pre}\\s*(\\d+)$`, 'i'));
                if (m) n = Math.max(n, +m[1]);
            }
            return `${pre} ${n + 1}`;
        };
        const fromDev = locName(st.from).toUpperCase(), toDev = locName(st.to).toUpperCase();
        const sigF = val(root, 'aSig'), sigT = val(root, 'bSig');
        const dev = { from: [fromDev, val(root, 'aPort') || (prefix && nextPort(st.from, fromDev, prefix[0]))],
            to: [toDev, val(root, 'bPort') || (prefix && nextPort(st.to, toDev, prefix[1]))] };
        const step = (v, i) => (st.count > 1 && /\d+$/.test(v) ? v.replace(/\d+$/, m => String(+m + i)) : v);
        const legs = plan(project, st.count);
        for (const l of legs) if (!l.c) {
            l.c = { id: uid(), name: '', kind: 'tac', strands: 24, mode: 'SM', grade: 'OS2', unit: 'ft', length: '',
                connA: 'ST', connB: '', fromLoc: l.p, toLoc: l.q, labels: 'colors', subunits: false, bad: [] };
            project.cables.push(l.c);
        }
        const sideF = st.aIsA ? 'A' : 'B', sideT = st.aIsA ? 'B' : 'A';
        for (let i = 0; i < st.count; i++) {
            const made = legs.map((l, li) => {
                const c = l.c, eP = c.fromLoc === l.p ? 'a' : 'b', eQ = eP === 'a' ? 'b' : 'a';
                const ch = { id: uid(), type: k.type, strands: k.strands, cableId: c.id,
                    flow: k.flow === 'a2b' ? (eP === 'a' ? 'a2b' : 'b2a') : k.flow === 'b2a' ? (eP === 'a' ? 'b2a' : 'a2b') : k.flow,
                    assigned: at && at.cableId === c.id ? Array.from({ length: k.strands }, (_, j) => at.strand + i * k.strands + j).filter(x => x <= c.strands) : [],
                    name: st.count > 1 ? `${name || k.label} ${i + 1}` : (name || `${k.label} ${project.channels.length + 1}`) };
                if (name) ch.tag = st.count > 1 ? `${name} ${i + 1}` : name;   // the name typed here is shown beside the port, on the sheets and the node graph
                if (li === 0) { ch[eP + 'Name'] = dev.from[0]; ch[eP + 'Port'] = step(dev.from[1], i); }
                if (li === legs.length - 1) { ch[eQ + 'Name'] = dev.to[0]; ch[eQ + 'Port'] = step(dev.to[1], i); }
                // the signal typed for each end: what feeds it, or where it goes
                const sig = (e, v) => { if (v) applyPatch(ch, { [e === inputEnd(ch) ? 'patchIn' : 'patchOut']: st.count > 1 ? step(v, i) : v }); };
                if (li === 0) sig(eP, sigF);
                if (li === legs.length - 1) sig(eQ, sigT);
                if (k.ab) { ch[eP + 'Side'] = sideF; ch[eQ + 'Side'] = sideT; }
                project.channels.push(ch);
                recompute();
                return { ch, eP, eQ };
            });
            // couple each leg to the next with a barrel at the via point
            for (let li = 0; li + 1 < made.length; li++) {
                made[li].ch[made[li].eQ + 'Join'] = made[li + 1].ch.id;
                made[li + 1].ch[made[li + 1].eP + 'Join'] = made[li].ch.id;
            }
        }
        changed();
    }, wire);
    $('#modal-back .modal').classList.add('wide');
}

// ---- touch forms: locations, show info, + ADD FIBER -------------------------
const COMMON_LOCS = ['Truck', 'FOH', 'Stage Left', 'Stage Right', 'Upstage', 'Shed', 'Monitor World', 'Video World', 'Broadcast', 'Green Room'];
function locationsForm(first) {
    const list = project.locations.map(l => ({ ...l }));
    const html = `<div class="full qk">
        ${first ? '<p class="hint" style="font-size:15px;margin:0">Start with every place your fiber runs between. Tap to add, tap a name to rename it.</p>' : ''}
        <div class="qk-h">Locations</div><div class="qk-locs" id="lc-list"></div>
        <div class="qk-h">Tap to add</div><div class="qk-row" id="lc-common"></div>
        <div class="qk-add"><input type="text" id="lc-new" placeholder="Type another place, e.g. Video Village"><button type="button" class="qk-btn sm on" id="lc-add"><b>+ Add</b></button></div>
      </div>`;
    const wire = root => {
        const draw = () => {
            root.querySelector('#lc-list').innerHTML = list.length ? list.map((l, i) => `<div class="qk-loc"><input data-i="${i}" value="${esc(l.name)}"><button type="button" class="qk-x" data-del="${i}" title="Remove">✕</button></div>`).join('')
                : '<span class="hint">None yet.</span>';
            root.querySelector('#lc-common').innerHTML = COMMON_LOCS.filter(n => !list.some(l => l.name.toLowerCase() === n.toLowerCase()))
                .map(n => `<button type="button" class="qk-btn sm" data-common="${esc(n)}"><b>+ ${esc(n)}</b></button>`).join('');
        };
        const add = n => { n = String(n || '').trim(); if (n && !list.some(l => l.name.toLowerCase() === n.toLowerCase())) list.push({ id: uid(), name: n, where: '' }); draw(); };
        root.addEventListener('click', e => {
            const b = e.target.closest('button'); if (!b) return;
            if (b.dataset.common) add(b.dataset.common);
            else if (b.dataset.del != null) {
                const l = list[+b.dataset.del];
                if (project.cables.some(c => c.fromLoc === l.id || c.toLoc === l.id) && !confirm(`Fiber runs to ${l.name}. Remove it anyway?`)) return;
                list.splice(+b.dataset.del, 1); draw();
            } else if (b.id === 'lc-add') { const inp = root.querySelector('#lc-new'); add(inp.value); inp.value = ''; inp.focus(); }
        });
        root.addEventListener('input', e => { if (e.target.dataset.i != null) list[+e.target.dataset.i].name = e.target.value; });
        root.querySelector('#lc-new').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(e.target.value); e.target.value = ''; } });
        draw();
    };
    openModal(first ? 'Where does your fiber run?' : 'Locations', html, root => {
        const typed = root.querySelector('#lc-new').value.trim();
        if (typed && !list.some(l => l.name.toLowerCase() === typed.toLowerCase())) list.push({ id: uid(), name: typed, where: '' });
        const gone = new Set(project.locations.map(l => l.id).filter(id => !list.some(l => l.id === id)));
        // a renamed place carries its devices with it: the ones named after it follow the new name
        const r0 = autoAssign(project);
        for (const l of project.locations) {
            const nl = list.find(x => x.id === l.id), to = nl && nl.name.trim();
            if (!to || to === l.name) continue;
            for (const ch of project.channels) for (const e of ['a', 'b'])
                if (endLocation(project, r0, ch, e) === l.id && String(ch[e + 'Name'] || '').trim().toLowerCase() === l.name.trim().toLowerCase()) ch[e + 'Name'] = to.toUpperCase();
        }
        project.locations = list.filter(l => l.name.trim()).map(l => ({ ...l, name: l.name.trim() }));
        project.cables.forEach(c => { if (gone.has(c.fromLoc)) c.fromLoc = ''; if (gone.has(c.toLoc)) c.toLoc = ''; });
        changed();
        if (first && project.locations.length > 1) setTimeout(() => fiberQuickForm(), 50);
    }, wire);
    $('#modal-back .modal').classList.add('wide');
    if (first) $('#modal-ok').textContent = 'Next: add fiber';
}

function showInfoForm() {
    const p = project;
    const fields = [['name', 'Show / project name'], ['venue', 'Venue'], ['date', 'Date'], ['company', 'Company (Property of)'], ['companyLine', 'Company web / phone'],
        ['designer', 'Designer'], ['projectManager', 'Project manager'], ['drafter', 'Drafter'], ['engineer', 'Engineer'], ['revision', 'Revision, e.g. 1.1'],
        ['sheetPrefix', 'Sheet number prefix, e.g. 3.'], ['notes', 'Notes']];
    const html = fields.map(([k, label]) => `<label class="f${k === 'name' || k === 'notes' ? ' full' : ''}"><span>${label}</span><input type="text" name="${k}" value="${esc(p[k] || '')}"></label>`).join('')
        + `<label class="f"><span>Paper</span><select name="sheetSize">${Object.entries(SHEET_SIZES).map(([k, z]) => `<option value="${k}"${sheetOf(p).key === k ? ' selected' : ''}>${esc(z.name)}</option>`).join('')}</select></label>`
        + (p.locations.length || p.cables.length ? '' : '<div class="full"><button type="button" class="btn btn-sm" id="si-demo">Fill with a demo show</button></div>');
    openModal('Show info', html, root => {
        for (const [k] of fields) p[k] = val(root, k);
        p.sheetSize = root.querySelector('[name=sheetSize]').value;
        if (!p.name) p.name = 'Untitled show';
        changed();
    }, root => { const d = root.querySelector('#si-demo'); if (d) d.onclick = () => { closeModal(); fillDemo(); }; });
}

// + ADD FIBER: tap the two places, the kind, the ends and the strand count.
const FIBER_KINDS = ['tac', 'opticalcon-duo', 'opticalcon-quad', 'smpte', 'mtp', 'breakout'];
const FIBER_ENDS = ['ST', 'LC duplex', 'SC duplex', 'opticalCON DUO', 'opticalCON QUAD', 'MTP / MPO-12', 'SMPTE 304M (LEMO 3K.93C)'];
function fiberQuickForm(preset = {}) {
    if (project.locations.length < 2) { toast('Add at least two locations first.'); return locationsForm(true); }
    const st = { from: preset.fromLoc || project.locations[0].id, to: preset.toLoc || project.locations[1].id,
        kind: localGet('ofp.fiberKind', 'tac'), strands: +localGet('ofp.fiberStrands', '24') || 24, conn: localGet('ofp.fiberConn', 'ST'), mode: 'SM' };
    const locBtns = (which, sel, skip) => project.locations.filter(l => l.id !== skip).map(l =>
        `<button type="button" class="qk-btn loc${l.id === sel ? ' on' : ''}" data-${which}="${esc(l.id)}"><b>${esc(l.name)}</b></button>`).join('')
        + (st.adding === which
            ? `<span class="qk-add"><input type="text" id="fq-newloc" placeholder="New location name" autocomplete="off"><button type="button" class="qk-btn sm on" data-addok="${which}"><b>Add</b></button><button type="button" class="qk-btn sm" data-addno="1"><b>✕</b></button></span>`
            : `<button type="button" class="qk-btn loc plus" data-addloc="${which}" title="Add a new location"><b>+</b></button>`);
    const html = `<div class="full qk">
        <div class="qk-route" id="fq-route"></div>
        <div class="qk-h">Fiber</div><div class="qk-row" id="fq-kind"></div>
        <div class="qk-h">Strands</div><div class="qk-row" id="fq-n"></div>
        <div class="qk-h">Ends</div><div class="qk-row" id="fq-conn"></div>
        <div class="qk-h">Mode</div><div class="qk-row" id="fq-mode"></div>
        <div class="qk-h">Length (ft, optional)</div><input type="number" name="length" min="0" placeholder="500">
        <button type="button" class="btn btn-sm" id="fq-more">More options…</button>
      </div>`;
    const draw = root => {
        root.querySelector('#fq-route').innerHTML = `
            <div class="qk-side from"><div class="qk-h">From</div><div class="qk-row">${locBtns('from', st.from, st.to)}</div></div>
            <div class="qk-mid"><div class="qk-h">&nbsp;</div><b style="font-size:28px;color:#888">⇄</b></div>
            <div class="qk-side to"><div class="qk-h">To</div><div class="qk-row">${locBtns('to', st.to, st.from)}</div></div>`;
        root.querySelector('#fq-kind').innerHTML = FIBER_KINDS.map(id => `<button type="button" class="qk-btn sm${id === st.kind ? ' on' : ''}" data-kind="${id}"><b>${esc(kindOf(id).short)}</b></button>`).join('');
        root.querySelector('#fq-n').innerHTML = kindOf(st.kind).counts.map(n => `<button type="button" class="qk-btn sm${n === st.strands ? ' on' : ''}" data-n="${n}"><b>${n}</b></button>`).join('');
        root.querySelector('#fq-conn').innerHTML = FIBER_ENDS.map(x => `<button type="button" class="qk-btn sm${x === st.conn ? ' on' : ''}" data-conn="${esc(x)}"><b>${esc(x.replace(/ \(.*\)$/, ''))}</b></button>`).join('');
        root.querySelector('#fq-mode').innerHTML = Object.entries(MODES).map(([k, v]) => `<button type="button" class="qk-btn sm${k === st.mode ? ' on' : ''}" data-mode="${k}"><b>${esc(v)}</b></button>`).join('');
        const nl = root.querySelector('#fq-newloc'); if (nl) nl.focus();
    };
    const addLoc = (root, which) => {
        const name = (root.querySelector('#fq-newloc')?.value || '').trim();
        if (!name) return toast('Type a name for the new location.');
        const dup = project.locations.find(l => l.name.toLowerCase() === name.toLowerCase());
        const loc = dup || { id: uid(), name, where: '' };
        if (!dup) project.locations.push(loc);
        st[which] = loc.id;
        if (st.from === st.to) { const o = project.locations.find(l => l.id !== loc.id); if (o) st[which === 'from' ? 'to' : 'from'] = o.id; }
        st.adding = null; changed(); draw(root);
    };
    const wire = root => {
        draw(root);
        root.addEventListener('keydown', e => {
            if (e.target.id !== 'fq-newloc') return;
            if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); addLoc(root, st.adding); }
            else if (e.key === 'Escape') { e.stopPropagation(); st.adding = null; draw(root); }
        }, true);
        root.addEventListener('click', e => {
            const b = e.target.closest('button'); if (!b) return;
            const d = b.dataset;
            if (d.addloc) st.adding = d.addloc;
            else if (d.addok) return addLoc(root, d.addok);
            else if (d.addno) st.adding = null;
            else if (d.from) st.from = d.from;
            else if (d.to) st.to = d.to;
            else if (d.kind) {
                st.kind = d.kind; const k = kindOf(d.kind);
                if (!k.counts.includes(st.strands)) st.strands = k.counts.includes(k.strands) ? k.strands : k.counts[0];
                if (k.ends) st.conn = k.ends;
            }
            else if (d.n) st.strands = +d.n;
            else if (d.conn) st.conn = d.conn;
            else if (d.mode) st.mode = d.mode;
            else if (b.id === 'fq-more') { closeModal(); return cableForm(null, { fromLoc: st.from, toLoc: st.to, kind: st.kind, strands: st.strands, connA: st.conn, mode: st.mode }); }
            else return;
            draw(root);
        });
    };
    openModal('Add fiber', html, root => {
        if (st.from === st.to) { toast('Pick two different places.'); return false; }
        localSet('ofp.fiberKind', st.kind); localSet('ofp.fiberStrands', String(st.strands)); localSet('ofp.fiberConn', st.conn);
        project.cables.push({ id: uid(), name: '', kind: st.kind, strands: st.strands, mode: st.mode,
            grade: (GRADES[st.mode] || [])[0] || '', unit: 'ft', length: val(root, 'length'), connA: st.conn, connB: '',
            fromLoc: st.from, toLoc: st.to, labels: 'colors', subunits: false, bad: [], notes: '' });
        changed();
        toast('Fiber added: tap a strand on the sheet to put a signal on it.');
    }, wire);
    $('#modal-back .modal').classList.add('wide');
    $('#modal-ok').textContent = 'Add fiber';
}

// Every fiber, to edit or remove (the side panel's fiber list, as a popup).
function fibersForm() {
    const html = `<div class="full fib-list">${project.cables.length ? project.cables.map(c => {
        const used = Object.keys(result.usage[c.id] || {}).length;
        return `<div class="fib-row"><div class="grow"><b>${esc(c.name || cableTitle(c))}</b><br><span>${esc([cableTitle(c), connectorText(c), `${used}/${c.strands} used`].filter(Boolean).join(' · '))}</span></div>
            <button type="button" class="qk-btn sm" data-edit="${esc(c.id)}"><b>Edit</b></button><button type="button" class="qk-btn sm" data-del="${esc(c.id)}"><b>✕</b></button></div>`;
    }).join('') : '<span class="hint">No fiber yet. Tap + ADD FIBER.</span>'}</div>`;
    openModal('Fibers', html, () => {}, root => {
        root.addEventListener('click', e => {
            const b = e.target.closest('button'); if (!b) return;
            if (b.dataset.edit) { closeModal(); cableForm(project.cables.find(c => c.id === b.dataset.edit)); }
            else if (b.dataset.del) {
                const on = project.channels.filter(x => x.cableId === b.dataset.del);
                if (!confirm(on.length ? `Remove this fiber and its ${on.length} signal${on.length > 1 ? 's' : ''}?` : 'Remove this fiber?')) return;
                on.forEach(ch => removeChain(ch));
                project.cables = project.cables.filter(x => x.id !== b.dataset.del);
                changed(); closeModal(); fibersForm();
            }
        });
    });
    $('#modal-back .modal').classList.add('wide');
    $('#modal-ok').textContent = 'Done';
}

function channelForm(ch, at, full) {
    if (!ch && !full) return quickChannelForm(at);
    const isNew = !ch;
    const lastFiber = localGet('ofp.lastFiber', '');
    ch = ch || { type: 'sfp', strands: 2, flow: 'duplex',
        cableId: at ? at.cableId : project.cables.some(c => c.id === lastFiber) ? lastFiber : (project.cables[0] || {}).id || '' };
    const cableOpts = project.cables.map(c => opt(c.id, `${c.name || cableTitle(c)} · ${cableTitle(c)}`, ch.cableId)).join('');
    const html = `
      <label class="f"><span>Type</span><select name="type">${CHANNEL_TYPES.map(t => opt(t.id, t.label, ch.type)).join('')}</select></label>
      <label class="f"><span>Fiber</span><select name="cableId">${cableOpts}</select></label>
      <label class="f full"><span>Channel name</span><input type="text" name="name" value="${esc(ch.name || '')}" placeholder="e.g. Cam 1, Dante primary, Screen A"></label>
      <label class="f"><span id="lbl-a">At end A · plugs into</span><input type="text" name="aName" value="${esc(ch.aName || '')}" placeholder="e.g. CCU 1, NovaPro UHD Jr"></label>
      <label class="f"><span>Port</span><input type="text" name="aPort" value="${esc(ch.aPort || '')}" placeholder="e.g. OPT 1, SFP 1"></label>
      <label class="f"><span id="lbl-b">At end B · plugs into</span><input type="text" name="bName" value="${esc(ch.bName || '')}" placeholder="e.g. Base station 1, CVT4K-S"></label>
      <label class="f"><span>Port</span><input type="text" name="bPort" value="${esc(ch.bPort || '')}" placeholder="e.g. OPT 1"></label>
      <label class="f"><span id="lbl-ca">Converter at end A</span><select name="aConv">${opt('', 'None: plugs straight into the fiber', ch.aConv || '')}${CONNECTORS.map(x => opt(x, `Convert to ${x}`, ch.aConv || '')).join('')}</select></label>
      <label class="f"><span id="lbl-cb">Converter at end B</span><select name="bConv">${opt('', 'None: plugs straight into the fiber', ch.bConv || '')}${CONNECTORS.map(x => opt(x, `Convert to ${x}`, ch.bConv || '')).join('')}</select></label>
      <label class="f"><span id="lbl-ba">Barrel at end A</span><select name="aBarrel">${barrelOpts(ch.aBarrel)}</select></label>
      <label class="f"><span id="lbl-bb">Barrel at end B</span><select name="bBarrel">${barrelOpts(ch.bBarrel)}</select></label>
      <label class="f"><span id="lbl-ja">Barrel through to, at end A</span><select name="aJoin">${joinOpts(ch, ch.aJoin)}</select></label>
      <label class="f"><span id="lbl-jb">Barrel through to, at end B</span><select name="bJoin">${joinOpts(ch, ch.bJoin)}</select></label>
      <label class="f"><span>Strands grouped</span><input type="number" name="strands" min="1" max="48" value="${ch.strands}"></label>
      <label class="f"><span>How they run</span><select name="flow">${Object.entries(FLOWS).map(([k, v]) => opt(k, v, ch.flow)).join('')}</select></label>
      ${isNew ? `<label class="f"><span>How many channels</span><input type="number" name="count" min="1" max="96" value="1"></label>
        <p class="hint" style="align-self:end">More than one numbers them (Cam 1, Cam 2…) and steps the ports when they end in a number.</p>` : ''}
      <p class="hint full" id="ch-next"></p>`;
    const wire = root => {
        const cableSel = root.querySelector('[name=cableId]'), typeSel = root.querySelector('[name=type]');
        const ends = () => {
            const c = project.cables.find(x => x.id === cableSel.value);
            $('#lbl-a').textContent = `At ${c ? locName(c.fromLoc) : 'end A'} · plugs into`;
            $('#lbl-b').textContent = `At ${c ? locName(c.toLoc) : 'end B'} · plugs into`;
            $('#lbl-ca').textContent = `Converter at ${c ? locName(c.fromLoc) : 'end A'}${c ? ` (fiber end: ${connectorAt(c, 'a') || '?'})` : ''}`;
            $('#lbl-cb').textContent = `Converter at ${c ? locName(c.toLoc) : 'end B'}${c ? ` (fiber end: ${connectorAt(c, 'b') || '?'})` : ''}`;
            $('#lbl-ba').textContent = `Barrel at ${c ? locName(c.fromLoc) : 'end A'}`;
            $('#lbl-bb').textContent = `Barrel at ${c ? locName(c.toLoc) : 'end B'}`;
            $('#lbl-ja').textContent = `At ${c ? locName(c.fromLoc) : 'end A'}, barrel through to`;
            $('#lbl-jb').textContent = `At ${c ? locName(c.toLoc) : 'end B'}, barrel through to`;
            if (!isNew || !c) { $('#ch-next').textContent = ''; return; }
            const n = parseInt(root.querySelector('[name=strands]').value, 10) || 1;
            const trial = autoAssign({ ...project, channels: [...project.channels, { id: '__new', cableId: c.id, strands: n, assigned: at && at.cableId === c.id ? Array.from({ length: n }, (_, k) => at.strand + k) : [] }] });
            const a = trial.assignments.__new;
            $('#ch-next').textContent = a ? `It will go on ${c.name}: ${a.strands.map(s => strandName(s, c)).join(', ')}.` : `${c.name} has no ${n} good strand${n > 1 ? 's' : ''} left.`;
        };
        typeSel.onchange = () => {
            const t = channelTypeOf(typeSel.value);
            root.querySelector('[name=strands]').value = t.strands;
            root.querySelector('[name=flow]').value = t.flow;
            ends();
        };
        cableSel.onchange = ends;
        root.querySelector('[name=strands]').oninput = ends;
        ends();
    };
    openModal(isNew ? 'New channel' : `Edit ${ch.name || 'channel'}`, html, root => {
        const strands = Math.max(1, parseInt(val(root, 'strands'), 10) || 1);
        const base = {
            name: val(root, 'name'), type: val(root, 'type'), cableId: val(root, 'cableId'), strands, flow: val(root, 'flow'),
            aName: val(root, 'aName'), aPort: val(root, 'aPort'), bName: val(root, 'bName'), bPort: val(root, 'bPort'),
            aConv: val(root, 'aConv'), bConv: val(root, 'bConv'),
            aBarrel: val(root, 'aBarrel'), bBarrel: val(root, 'bBarrel'),
        };
        const joins = { a: val(root, 'aJoin'), b: val(root, 'bJoin') };
        if (!base.cableId) { toast('Pick the fiber this channel runs on.'); return false; }
        localSet('ofp.lastFiber', base.cableId);
        if (!isNew) {
            if (ch.cableId !== base.cableId || ch.strands !== strands) ch.assigned = [];
            Object.assign(ch, base); setJoin(ch, 'a', joins.a); setJoin(ch, 'b', joins.b); changed(); return;
        }
        const n = Math.max(1, parseInt(val(root, 'count'), 10) || 1);
        const step = (v, i) => (n > 1 && /\d+$/.test(v) ? v.replace(/\d+$/, m => String(+m + i)) : v);
        const t = channelTypeOf(base.type);
        for (let i = 0; i < n; i++) {
            const want = at && i === 0 && base.cableId === at.cableId ? Array.from({ length: strands }, (_, k) => at.strand + k) : [];
            const made = {  ...base, id: uid(), assigned: want,
                name: n > 1 ? `${base.name || t.short} ${i + 1}` : (base.name || `${t.short} ${project.channels.length + 1}`),
                aPort: step(base.aPort, i), bPort: step(base.bPort, i) };
            project.channels.push(made);
            if (i === 0) { setJoin(made, 'a', joins.a); setJoin(made, 'b', joins.b); }
            recompute();
        }
        changed();
    }, wire);
}

// Drag one channel onto another: they trade fibers and strands. Onto a
// spare strand on the strand map: it moves there (and onto that fiber).
function swapChannels(idA, idB) {
    const a = project.channels.find(x => x.id === idA), b = project.channels.find(x => x.id === idB);
    if (!a || !b || a === b) return;
    if ((a.strands || 1) !== (b.strands || 1)) {
        toast(`${a.name} takes ${a.strands} strand${a.strands > 1 ? 's' : ''} and ${b.name} takes ${b.strands}, so they can't swap.`);
        return;
    }
    [a.cableId, b.cableId] = [b.cableId, a.cableId];
    [a.assigned, b.assigned] = [b.assigned, a.assigned];
    toast(`Swapped ${a.name} and ${b.name}.`);
    changed();
}

// Turn a channel end for end: what was at its A end is now at its B end.
// Turn a one-way signal round. The labels belong to the ends, not to in/out,
// so each end keeps what it shows.
function swapFlowKeepLabels(ch) {
    const lab = { a: patchSignal(ch, 'a'), b: patchSignal(ch, 'b') };
    ch.flow = ch.flow === 'a2b' ? 'b2a' : 'a2b';
    const ie = inputEnd(ch), oe = ie === 'a' ? 'b' : 'a';
    ch.patchIn = lab[ie]; ch.patchOut = lab[oe];
}
function swapEnds(ch) {
    const sufs = new Set(Object.keys(ch).map(k => /^[ab]([A-Z].*)$/.exec(k)).filter(Boolean).map(m => m[1]));
    const flip = (x, y) => { const t = ch[x]; if (ch[y] === undefined) delete ch[x]; else ch[x] = ch[y]; if (t === undefined) delete ch[y]; else ch[y] = t; };
    for (const s of sufs) flip('a' + s, 'b' + s);
    flip('patchedA', 'patchedB');
    if (ch.flow === 'a2b') ch.flow = 'b2a'; else if (ch.flow === 'b2a') ch.flow = 'a2b';
}

// Add signals at one location: how many of each kind. They wait unpatched on
// that location's device until each port is dragged onto a fiber.
const LOC_PREFIX = { 'sdi-tx': () => 'TX', 'sdi-rx': () => 'RX', net: s => `NET ${s}`, 'net-duplex': () => 'NET', audio: s => `AUDIO ${s}`,
    camera: () => 'CAM', 'oc-duo': () => 'DUO', 'oc-quad': () => 'QUAD', 'led-bidi': s => `OPT ${s}`, 'led-duplex': () => 'OPT' };
function locSignalsForm(locId) {
    if (!project.locations.length) return toast('Add a location first.');
    const st = { loc: project.locations.some(l => l.id === locId) ? locId : localGet('ofp.addLoc', '') , n: {} };
    if (!project.locations.some(l => l.id === st.loc)) st.loc = project.locations[0].id;
    const keys = k => k.ab ? [`${k.id}:A`, `${k.id}:B`] : [k.id];
    const html = `<div class="full qk">
        <div class="qk-h">At</div><div class="qk-row" id="as-locs"></div>
        <div class="qk-h">Device</div><div class="qk-row" id="as-devs"></div><input type="text" name="dev" id="as-dev" placeholder="Device name">
        <div class="qk-h">How many of each</div><div class="as-grid" id="as-kinds"></div>
        <p class="hint" id="as-next"></p>
      </div>`;
    const portsAt = (loc, dev) => {
        const out = [];
        for (const x of project.channels) for (const e of ['a', 'b']) {
            const here = endLocation(project, result, x, e) || (e === 'a' && x.homeLoc && !result.assignments[x.id] ? x.homeLoc : '');
            if (here === loc && String(x[e + 'Name'] || '').trim().toLowerCase() === dev.toLowerCase()) out.push(String(x[e + 'Port'] || ''));
        }
        return out;
    };
    const next = (taken, pre) => {
        let n = 0;
        for (const t of taken) { const m = t.match(new RegExp(`^${pre}\\s*(\\d+)$`, 'i')); if (m) n = Math.max(n, +m[1]); }
        return n + 1;
    };
    const plan = dev => {
        const taken = portsAt(st.loc, dev), out = [];
        for (const k of QUICK) for (const key of keys(k)) {
            const c = st.n[key] || 0; if (!c) continue;
            const side = key.endsWith(':B') ? 'B' : 'A', pre = LOC_PREFIX[k.id](side), from = next(taken, pre);
            out.push({ k, side, pre, from, to: from + c - 1 });
        }
        return out;
    };
    const devOf = root => (root.querySelector('#as-dev').value || '').trim() || locName(st.loc).toUpperCase();
    const draw = root => {
        root.querySelector('#as-locs').innerHTML = project.locations.map(l =>
            `<button type="button" class="qk-btn loc${l.id === st.loc ? ' on' : ''}" data-asloc="${esc(l.id)}"><b>${esc(l.name)}</b></button>`).join('');
        // the devices already at this place, busiest first; the first is picked unless one was typed
        const devs = new Map();
        for (const x of project.channels) for (const e of ['a', 'b']) {
            const here = endLocation(project, result, x, e) || (e === 'a' && x.homeLoc && !result.assignments[x.id] ? x.homeLoc : '');
            const nm = String(x[e + 'Name'] || '').trim();
            if (here === st.loc && nm) devs.set(nm, (devs.get(nm) || 0) + 1);
        }
        const list = [...devs].sort((p, q) => q[1] - p[1]).map(([nm]) => nm);
        const dv = root.querySelector('#as-dev'); if (!dv.dataset.typed) dv.value = list[0] || locName(st.loc).toUpperCase();
        root.querySelector('#as-devs').innerHTML = list.length > 1 ? list.map(nm => `<button type="button" class="qk-btn sm${nm === dv.value ? ' on' : ''}" data-asdev="${esc(nm)}"><b>${esc(nm)}</b></button>`).join('') : '';
        root.querySelector('#as-kinds').innerHTML = QUICK.map(k => `<div class="as-kind"><div class="as-name"><b>${esc(k.label)}</b><span>${esc(k.ab ? 'A / B' : k.strands + ' strand' + (k.strands > 1 ? 's' : ''))}</span></div>
            ${keys(k).map(key => `<div class="as-step">${k.ab ? `<i>${key.slice(-1)}</i>` : ''}<button type="button" class="qk-btn" data-asn="${key}" data-d="-1">−</button><b>${st.n[key] || 0}</b><button type="button" class="qk-btn" data-asn="${key}" data-d="1">+</button></div>`).join('')}</div>`).join('');
        const p = plan(devOf(root));
        root.querySelector('#as-next').textContent = p.length ? `Adds ${p.map(x => x.from === x.to ? `${x.pre} ${x.from}` : `${x.pre} ${x.from}–${x.to}`).join(', ')} on ${devOf(root)}. Then drag each port dot onto a fiber.` : 'Pick how many of each.';
    };
    const wire = root => {
        draw(root);
        root.querySelector('#as-dev').addEventListener('input', e => { e.target.dataset.typed = '1'; root.querySelector('#as-next') && draw(root); });
        root.addEventListener('click', e => {
            const b = e.target.closest('button'); if (!b) return;
            if (b.dataset.asloc) { st.loc = b.dataset.asloc; localSet('ofp.addLoc', st.loc); delete root.querySelector('#as-dev').dataset.typed; }
            else if (b.dataset.asdev) { const dv = root.querySelector('#as-dev'); dv.value = b.dataset.asdev; dv.dataset.typed = '1'; }
            else if (b.dataset.asn) st.n[b.dataset.asn] = Math.max(0, Math.min(96, (st.n[b.dataset.asn] || 0) + +b.dataset.d));
            else return;
            draw(root);
        });
    };
    openModal('Add signals at a location', html, root => {
        const dev = devOf(root), p = plan(dev);
        if (!p.length) { toast('Pick how many of each.'); return false; }
        for (const x of p) for (let i = x.from; i <= x.to; i++) {
            const k = x.k, ch = { id: uid(), type: k.type, strands: k.strands, flow: k.flow, name: `${x.pre} ${i}`, assigned: [],
                homeLoc: st.loc, aName: dev, aPort: `${x.pre} ${i}` };
            if (k.ab) { ch.aSide = x.side; ch.bSide = x.side === 'A' ? 'B' : 'A'; }
            project.channels.push(ch);
        }
        localSet('ofp.addLoc', st.loc);
        changed();
    }, wire);
    $('#modal-back .modal').classList.add('wide');
}

// Patch an unpatched port through to a port at another location in one go:
// on the fiber between them, or hop by hop through barrels at the places in
// between. Clicked hops (via) are used as given; with none, the shortest route
// of fibers with room is found. A TX goes to an RX, an A to a B, and both ends
// must be the same kind. Dropped on a location, it takes that location's next
// free port that fits.
const isLoose = ch => ch && ch.homeLoc && !project.cables.some(c => c.id === ch.cableId);
function routeSignal(srcId, target, via) {
    const src = project.channels.find(x => x.id === srcId);
    if (!isLoose(src)) return toast('Only a port that is not patched yet can be routed. Click a patched one to change its strands.');
    const nat = (a, b) => String(a.aPort || '').localeCompare(String(b.aPort || ''), undefined, { numeric: true });
    const want = { tx: 'RX', rx: 'TX', A: 'B side', B: 'A side' }[signalRole(src)] || channelTypeOf(src.type).short;
    let dst;
    if (target.chId) {
        dst = project.channels.find(x => x.id === target.chId);
        if (!dst || dst === src) return;
        if (!isLoose(dst)) return toast(`${dst.aPort || dst.name} is already patched.`);
        if (!signalFits(src, dst)) return toast(`${src.aPort} can't go to ${dst.aPort}: a TX goes to an RX, an A to a B, and both must be the same kind.`);
    } else {
        dst = project.channels.filter(x => x !== src && isLoose(x) && x.homeLoc === target.loc && signalFits(src, x)).sort(nat)[0];
        if (!dst) return toast(`${locName(target.loc)} has no free ${want} for ${src.aPort}. Add signals there first.`);
    }
    const A = src.homeLoc, B = dst.homeLoc;
    if (A === B) return toast(`${src.aPort} and ${dst.aPort} are both at ${locName(A)}.`);
    const n = src.strands || 1;
    const room = c => {
        const taken = new Set((c.bad || []).map(Number));
        Object.keys((result.usage || {})[c.id] || {}).forEach(k => taken.add(+k));
        const pk = pickStrands(c.strands, n, taken); return pk && !pk.split;
    };
    const legs = [];
    if (via && via.length) {
        let at = A;
        for (const id of via) {
            const c = project.cables.find(x => x.id === id); if (!c) return;
            const q = c.fromLoc === at ? c.toLoc : c.toLoc === at ? c.fromLoc : null;
            if (!q) return toast(`${c.name || 'That fiber'} doesn't start at ${locName(at)}.`);
            if (!room(c)) return toast(`${c.name || 'That fiber'} has no ${n} free strand${n > 1 ? 's' : ''} side by side.`);
            legs.push({ p: at, q, c }); at = q;
        }
        if (at !== B) return toast(`The hops end at ${locName(at)}, not ${locName(B)}.`);
    } else {
        // shortest route over fibers with room: fewest hops, then fibers in the order they were made
        const prev = new Map([[A, null]]), queue = [A];
        while (queue.length && !prev.has(B)) {
            const at = queue.shift();
            for (const c of project.cables) {
                const q = c.fromLoc === at ? c.toLoc : c.toLoc === at ? c.fromLoc : null;
                if (!q || prev.has(q) || !room(c)) continue;
                prev.set(q, { at, c }); queue.push(q);
            }
        }
        if (!prev.has(B)) return toast(`No fiber with ${n} free strand${n > 1 ? 's' : ''} runs from ${locName(A)} to ${locName(B)}, directly or through barrels.`);
        for (let q = B; prev.get(q); q = prev.get(q).at) legs.unshift({ p: prev.get(q).at, q, c: prev.get(q).c });
    }
    const sigA = patchSignal(src, 'a'), sigB = patchSignal(dst, 'a');
    const made = legs.map((l, li) => {
        const c = l.c, eP = c.fromLoc === l.p ? 'a' : 'b', eQ = eP === 'a' ? 'b' : 'a';
        const ch = { id: uid(), type: src.type, strands: n, cableId: c.id, assigned: [], name: src.name || src.aPort || 'Signal',
            flow: src.flow === 'a2b' ? (eP === 'a' ? 'a2b' : 'b2a') : src.flow === 'b2a' ? (eP === 'a' ? 'b2a' : 'a2b') : src.flow };
        if (src.aSide) { ch[eP + 'Side'] = src.aSide; ch[eQ + 'Side'] = src.aSide === 'A' ? 'B' : 'A'; }
        if (src.tag || dst.tag) ch.tag = src.tag || dst.tag;
        if (li === 0) { ch[eP + 'Name'] = src.aName; ch[eP + 'Port'] = src.aPort; if (sigA) applyPatch(ch, { [eP === inputEnd(ch) ? 'patchIn' : 'patchOut']: sigA }); }
        if (li === legs.length - 1) { ch[eQ + 'Name'] = dst.aName; ch[eQ + 'Port'] = dst.aPort; if (sigB) applyPatch(ch, { [eQ === inputEnd(ch) ? 'patchIn' : 'patchOut']: sigB }); }
        return { ch, eP, eQ };
    });
    for (let li = 0; li + 1 < made.length; li++) {
        made[li].ch[made[li].eQ + 'Join'] = made[li + 1].ch.id;
        made[li + 1].ch[made[li + 1].eP + 'Join'] = made[li].ch.id;
    }
    for (const x of [src, dst]) project.channels.splice(project.channels.indexOf(x), 1);
    project.channels.push(...made.map(x => x.ch));
    toast(`${src.aPort} at ${locName(A)} → ${dst.aPort} at ${locName(B)} on ${legs.map(l => l.c.name || cableTitle(l.c)).join(' ⊂⊃ ')}.`);
    changed();
    return true;
}

function moveChannel(id, cableId, start) {
    const ch = project.channels.find(x => x.id === id);
    const c = project.cables.find(x => x.id === cableId);
    if (!ch || !c) return;
    const n = ch.strands || 1;
    const want = Array.from({ length: n }, (_, k) => start + k);
    const bad = new Set((c.bad || []).map(Number));
    const busy = new Set(Object.entries(result.usage[c.id] || {}).filter(([, v]) => v !== id).map(([k]) => +k));
    const blocked = want.find(s => s > c.strands || bad.has(s) || busy.has(s));
    if (blocked) { toast(`${ch.name} needs ${n} free, good strand${n > 1 ? 's' : ''} from ${strandName(start, c)}; ${blocked > c.strands ? 'the fiber ends' : strandName(blocked, c) + ' is ' + (bad.has(blocked) ? 'bad' : 'taken')}.`); return; }
    if (ch.homeLoc && !project.cables.some(x => x.id === ch.cableId)) {
        if (c.fromLoc !== ch.homeLoc && c.toLoc !== ch.homeLoc) { toast(`${c.name || 'That fiber'} doesn't reach ${locName(ch.homeLoc)}.`); return; }
        if (c.fromLoc !== ch.homeLoc) swapEnds(ch);
    }
    delete ch.homeLoc;
    ch.cableId = c.id; ch.assigned = want;
    toast(`${ch.name} moved to ${c.name} ${want.map(s => strandName(s, c)).join(', ')}.`);
    changed();
}

// ---- events -----------------------------------------------------------------
// ---- the drawing: click anything to change it ---------------------------------
// A strand box or port opens the strand picker: the fibers between the same
// two places, every strand of the one shown, free / taken / bad. Click a
// free strand to move there, a taken one to swap, or mark strands bad. The
// fiber's pill opens what can be done to that fiber; a device box, the
// device.
let pop = null;
let popPos = { x: 0, y: 0 };
function closePop() { if (pop) { pop.remove(); pop = null; } $$('#view .picked').forEach(x => x.classList.remove('picked')); }
function popAt(x, y, html, wire) {
    if (pop) pop.remove();
    popPos = { x, y };
    pop = document.createElement('div');
    pop.className = 'pop';
    pop.innerHTML = html;
    // every pop-up has its own close button, top right
    const xb = document.createElement('button');
    xb.type = 'button'; xb.className = 'pop-x'; xb.title = 'Close (Esc)'; xb.textContent = '✕';
    xb.onclick = () => closePop();
    pop.prepend(xb);
    document.body.appendChild(pop);
    const r = pop.getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(x + 12, innerWidth - r.width - 8))}px`;
    pop.style.top = `${Math.max(8, Math.min(y - 20, innerHeight - r.height - 8))}px`;
    if (wire) wire(pop);
}
document.addEventListener('pointerdown', e => { if (pop && !pop.contains(e.target) && !e.target.closest('#modal-back')) closePop(); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && pop) closePop(); });

// The two places a channel runs between, from its fiber.
function channelPlaces(ch) {
    const c = project.cables.find(x => x.id === ch.cableId);
    return c ? [c.fromLoc, c.toLoc] : null;
}
const samePlaces = (c, pl) => !pl || ([c.fromLoc, c.toLoc].sort().join('|') === [...pl].sort().join('|'));

let badMode = false;
function strandPicker(id, x, y, cableId) {
    const ch = project.channels.find(v => v.id === id);
    if (!ch) return closePop();
    const places = channelPlaces(ch);
    const fibers = project.cables.filter(c => samePlaces(c, places));
    const c = fibers.find(v => v.id === cableId) || fibers.find(v => v.id === ch.cableId) || fibers[0];
    const n = ch.strands || 1;
    const mine = new Set(c && ch.cableId === c.id ? (ch.assigned || []).map(Number) : []);
    const bad = new Set(((c && c.bad) || []).map(Number));
    const usage = c ? result.usage[c.id] || {} : {};
    const who = s => project.channels.find(v => v.id === usage[s]);
    const grid = c ? Array.from({ length: c.strands }, (_, i) => i + 1).map(s => {
        const other = usage[s] && usage[s] !== id ? who(s) : null;
        const cls = mine.has(s) ? 'mine' : bad.has(s) ? 'bad' : other ? 'used' : 'free';
        const tip = mine.has(s) ? 'This channel' : bad.has(s) ? 'Bad strand' : other ? `${other.name}: click to swap` : 'Free: click to move here';
        return `<button type="button" class="${cls}" data-s="${s}" title="${esc(tip)}">${swatchHTML(s, c)}<span>${esc(strandName(s, c))}</span>${other ? `<small>${esc(other.name)}</small>` : ''}</button>`;
    }).join('') : '';
    const ends = `${esc(ch.aName || '—')} ${esc(ch.aPort || '')} → ${esc(ch.bName || '—')} ${esc(ch.bPort || '')}`;
    const html = `<div class="pop-h"><b>${esc(ch.name || 'Channel')}</b><span>${n} strand${n === 1 ? '' : 's'} · ${esc(channelTypeOf(ch.type).short)}</span></div>
        <div class="pop-sub">${ends}</div>
        <div class="pop-row"><label>Fiber</label><select data-pop="fiber">${fibers.map(v => opt(v.id, `${v.name}${v.auto ? ' (auto)' : ''} · ${cableTitle(v)}`, c && c.id)).join('')}</select>
          <button type="button" class="btn btn-sm" data-pop="addfiber" title="Add another fiber between these two places">+ Fiber</button></div>
        ${c ? `<div class="pop-grid${badMode ? ' badmode' : ''}">${grid}</div>` : '<div class="empty">No fiber between these places yet.</div>'}
        <div class="pop-row"><label class="chk"><input type="checkbox" data-pop="badmode"${badMode ? ' checked' : ''}> Click strands to mark them bad</label></div>
        ${barrelRows(ch)}
        <div class="pop-row"><span class="grow"></span>
          <button type="button" class="btn btn-sm" data-pop="edit">Edit channel…</button>
          <button type="button" class="btn btn-sm btn-danger" data-pop="remove">Remove</button></div>`;
    popAt(x, y, html, root => {
        root.dataset.ch = id;
        $$(`#view [data-ch="${CSS.escape(id)}"]`).forEach(el => el.classList.add('picked'));
        const again = cid => setTimeout(() => strandPicker(id, popPos.x, popPos.y, cid), 0);
        root.querySelector('[data-pop=fiber]').onchange = e => again(e.target.value);
        root.querySelector('[data-pop=badmode]').onchange = e => { badMode = e.target.checked; again(c && c.id); };
        wireBarrelRows(root, ch, () => again(c && c.id));
        root.querySelector('[data-pop=addfiber]').onclick = () => {
            closePop();
            const pl = places || [project.locations[0]?.id, project.locations[1]?.id];
            cableForm(null, { fromLoc: pl[0], toLoc: pl[1], connA: c ? c.connA : 'ST', strands: 24 });
        };
        root.querySelector('[data-pop=edit]').onclick = () => { closePop(); channelForm(ch); };
        root.querySelector('[data-pop=remove]').onclick = () => {
            closePop();
            const n = removeChain(ch);
            toast(n > 1 ? `${ch.name} removed, with the ${n - 1} barreled leg${n > 2 ? 's' : ''} it runs on through.` : `${ch.name} removed.`);
            changed();
        };
        const g = root.querySelector('.pop-grid');
        if (g) g.onclick = e => {
            const b = e.target.closest('button[data-s]'); if (!b) return;
            const s = +b.dataset.s;
            if (badMode) return toggleBad(c, s, e.clientX, e.clientY, () => { if (!pop) again(c.id); });
            if (mine.has(s) || bad.has(s)) return;
            const other = usage[s] && usage[s] !== id ? usage[s] : null;
            if (other) swapChannels(id, other);
            else moveChannel(id, c.id, n === 2 && s % 2 === 0 && s > 1 ? s - 1 : s);
            again(c.id);
        };
    });
}

// A fiber's pill: change it, renumber it, or add another beside it.
// Marks a strand bad (or good again). When the strand carries a channel of
// more than one strand (a duplex pair), asks: replace just this strand, or
// move the whole channel to fresh strands.
function toggleBad(c, s, x, y, after) {
    const bad = new Set((c.bad || []).map(Number));
    const set = () => { c.bad = [...bad].sort((p, q) => p - q); changed(); if (after) after(); };
    if (bad.has(s)) { bad.delete(s); toast(`${c.name} ${strandName(s, c)} marked good.`); return set(); }
    bad.add(s);
    const ch = project.channels.find(v => v.cableId === c.id && (v.assigned || []).map(Number).includes(s));
    if (!ch || (ch.assigned || []).length < 2) { toast(`${c.name} ${strandName(s, c)} marked bad.`); return set(); }
    const html = `<div class="pop-h"><b>${esc(strandName(s, c))} is bad</b><span>${esc(ch.name)} is on strands ${esc(ch.assigned.join(', '))}</span></div>
        <div class="pop-menu">
          <button type="button" class="btn btn-sm btn-primary" data-pop="one">Replace just strand ${s}</button>
          <button type="button" class="btn btn-sm" data-pop="all">Move all ${ch.assigned.length} strands</button>
          <button type="button" class="btn btn-sm" data-pop="cancel">Cancel</button>
        </div>`;
    popAt(x, y, html, root => root.addEventListener('click', e => {
        const b = e.target.closest('[data-pop]'); if (!b) return;
        closePop();
        if (b.dataset.pop === 'cancel') return;
        if (b.dataset.pop === 'all') ch.assigned = [];
        toast(b.dataset.pop === 'all' ? `${ch.name} moves to fresh strands.` : `Only strand ${s} of ${ch.name} is replaced.`);
        set();
    }));
}

function fiberMenu(cid, x, y) {
    const c = project.cables.find(v => v.id === cid);
    if (!c) return;
    const on = project.channels.filter(v => v.cableId === c.id);
    const used = on.reduce((k, v) => k + (v.assigned || []).length, 0);
    const ends = on.reduce((k, v) => k + endPatched(v, 'a') + endPatched(v, 'b'), 0);
    const html = `<div class="pop-h"><b>${esc(c.name)}</b><span>${esc(cableTitle(c))} ${esc(connectorText(c))}${c.auto ? ' · auto' : ''}</span></div>
        <div class="pop-sub">${esc(locName(c.fromLoc))} ⇄ ${esc(locName(c.toLoc))} · ${used}/${c.strands} strands used · ${(c.bad || []).length} bad</div>
        <div class="pop-menu">
          <button type="button" class="btn btn-sm" data-pop="edit">Edit fiber: type, length, connectors, bad strands…</button>
          <button type="button" class="btn btn-sm" data-pop="renumber">Renumber from strand 1 (TX first, device by device)</button>
          <button type="button" class="btn btn-sm" data-pop="add">Add another fiber between ${esc(locName(c.fromLoc))} and ${esc(locName(c.toLoc))}</button>
        </div>
        <div class="danger">
          <h5>DANGER ZONE · THIS FIBER ONLY</h5>
          <button type="button" class="dbtn" data-pop="unpatch"${ends ? '' : ' disabled'}><span>Unpatch all<small>${ends ? 'Clears the green “patched” marks. Keeps every channel.' : 'Nothing is patched on this fiber.'}</small></span><span class="ct">${ends} end${ends === 1 ? '' : 's'}</span></button>
          <button type="button" class="dbtn" data-pop="clear"${on.length ? '' : ' disabled'}><span>Clear all connections<small>${on.length ? 'Removes every channel from this fiber.' : 'This fiber has no channels.'}</small></span><span class="ct">${on.length} channel${on.length === 1 ? '' : 's'}</span></button>
        </div>`;
    popAt(x, y, html, root => {
        root.querySelector('[data-pop=edit]').onclick = () => { closePop(); cableForm(c); };
        root.querySelector('[data-pop=renumber]').onclick = () => {
            closePop();
            if (!confirm(`Renumber ${c.name} from strand 1? Channels already patched on it may move.`)) return;
            on.forEach(v => { v.assigned = []; });
            toast(`${c.name} renumbered.`);
            changed();
        };
        root.querySelector('[data-pop=add]').onclick = () => {
            closePop();
            cableForm(null, { fromLoc: c.fromLoc, toLoc: c.toLoc, connA: c.connA, connB: c.connB, kind: c.kind, mode: c.mode, grade: c.grade, strands: 24 });
        };
        root.querySelector('[data-pop=unpatch]').onclick = () => confirmFiberWipe(c, 'unpatch');
        root.querySelector('[data-pop=clear]').onclick = () => confirmFiberWipe(c, 'clear');
    });
}

// Unpatch all / Clear all connections for one fiber. Neither runs on a tap:
// the popup says exactly what will happen and the red button must be held.
const HOLD_MS = 1200;
function confirmFiberWipe(c, kind) {
    const on = project.channels.filter(v => v.cableId === c.id);
    const { x, y } = popPos || { x: 200, y: 200 };
    let body, label, run;
    if (kind === 'unpatch') {
        const ends = on.reduce((k, v) => k + endPatched(v, 'a') + endPatched(v, 'b'), 0);
        if (!ends) return;
        label = 'HOLD TO UNPATCH ALL';
        body = `<b>${ends} patched end${ends === 1 ? '' : 's'}</b> will go back to “not patched”.<br>
            <span class="keep">✓ Channels, ports and signal names stay.</span><br><span class="keep">✓ Other fibers are not touched.</span>`;
        run = () => {
            for (const v of on) { delete v.patched; delete v.patchedA; delete v.patchedB; }
            return `Unpatched ${ends} end${ends === 1 ? '' : 's'} on ${c.name}`;
        };
    } else {
        if (!on.length) return;
        // a barreled line is one line, so its legs on other fibers go with it
        const chain = new Set(on);
        for (const v of chain) for (const k of ['aJoin', 'bJoin']) {
            const o = v[k] && project.channels.find(z => z.id === v[k]);
            if (o) chain.add(o);
        }
        const extra = chain.size - on.length;
        label = 'HOLD TO CLEAR ALL CONNECTIONS';
        body = `<b>${on.length} channel${on.length === 1 ? '' : 's'}</b> will be removed and all ${c.strands} strands freed.${extra ? `<br><b>${extra} barreled leg${extra === 1 ? '' : 's'} on other fibers</b> run through them and go too.` : ''}<br>
            <span class="keep">✓ The fiber itself stays.</span><br><span class="keep">✓ Fully undoable.</span>`;
        run = () => {
            for (const v of [...on]) if (project.channels.includes(v)) removeChain(v);
            return `Cleared ${on.length} channel${on.length === 1 ? '' : 's'} from ${c.name}`;
        };
    }
    popAt(x, y, `<div class="pop-h"><b>${kind === 'unpatch' ? 'Unpatch all?' : 'Clear all connections?'}</b></div>
        <div class="what">${esc(c.name)}<br>${body}</div>
        <button type="button" class="hold" data-hold><i></i><span>${label}</span></button>
        <div class="hold-hint">Press and hold the red button for about a second.</div>
        <button type="button" class="cancel" data-cancel>Cancel</button>`, root => {
        const btn = root.querySelector('[data-hold]'), fill = btn.querySelector('i');
        let timer = null;
        const stop = () => { clearTimeout(timer); timer = null; fill.style.transition = 'width .18s'; fill.style.width = '0'; };
        const start = () => {
            if (timer) return;
            fill.style.transition = `width ${HOLD_MS}ms linear`; fill.style.width = '100%';
            timer = setTimeout(() => {
                timer = null; closePop();
                const msg = run();
                lastPush = 0; // its own undo step, never merged into the last edit
                changed();
                toastUndo(msg);
            }, HOLD_MS);
        };
        btn.addEventListener('pointerdown', e => { e.preventDefault(); start(); });
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(t => btn.addEventListener(t, stop));
        btn.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); start(); } });
        btn.addEventListener('keyup', stop);
        btn.addEventListener('contextmenu', e => e.preventDefault());
        root.querySelector('[data-cancel]').onclick = () => closePop();
    });
}

// A box at the end of a channel: edit that channel.
function deviceBoxClick(chId) {
    const ch = project.channels.find(v => v.id === chId);
    if (ch) channelForm(ch);
}

$('#view').addEventListener('mouseover', e => {
    const el = e.target.closest && e.target.closest('#view .dg [data-ch]');
    const id = el && el.dataset.ch;
    $$('#view .hl').forEach(x => { if (x.dataset.ch !== id) x.classList.remove('hl'); });
    if (id) $$(`#view .dg [data-ch="${CSS.escape(id)}"]`).forEach(x => x.classList.add('hl'));
});

// Source / destination typed straight on the sheet.
$('#view').addEventListener('change', e => {
    const inp = e.target.closest && e.target.closest('input[data-sig]');
    if (!inp) return;
    const [id, end] = inp.dataset.sig.split('|');
    const ch = project.channels.find(x => x.id === id);
    if (!ch) return;
    applyPatch(ch, { [end === inputEnd(ch) ? 'patchIn' : 'patchOut']: inp.value });
    changed();
});
$('#view').addEventListener('change', e => {
    const inp = e.target.closest && e.target.closest('input[data-port]');
    if (!inp) return;
    const [id, end] = inp.dataset.port.split('|');
    const ch = project.channels.find(x => x.id === id);
    if (!ch) return;
    applyPatch(ch, { [end === 'a' ? 'aPort' : 'bPort']: inp.value });
    changed();
});
const typed = el => el.matches && el.matches('input[data-sig], input[data-port]');
$('#view').addEventListener('keydown', e => { if (typed(e.target) && e.key === 'Enter') e.target.blur(); });
$('#view').addEventListener('input', e => { if (typed(e.target)) sizeSignals(e.target.parentElement); });
$('#view').addEventListener('click', e => {
    if (e.target.closest && e.target.closest('input[data-sig], input[data-port]')) return;
    const pill = e.target.closest('[data-pill]');
    if (pill) return fiberMenu(pill.dataset.pill, e.clientX, e.clientY);
    const box = e.target.closest('[data-box]');
    if (box) return deviceBoxClick(box.dataset.box, box.dataset.end);
    const spare = e.target.closest('[data-spare]');
    if (spare) {
        if (spare.classList.contains('bad')) return toast('That strand is marked bad. Unmark it on the strand map to use it.');
        const [cid, st] = spare.dataset.spare.split(':');
        return channelForm(null, { cableId: cid, strand: +st });
    }
    const pick = e.target.closest('.dg [data-ch], tr[data-pick]');
    if (pick) return strandPicker(pick.dataset.ch || pick.dataset.pick, e.clientX, e.clientY);
    const row = e.target.closest('tr[data-cable]');
    if (row) {
        const c = project.cables.find(x => x.id === row.dataset.cable);
        return toggleBad(c, +row.dataset.strand, e.clientX, e.clientY);
    }
    const card = e.target.closest('[data-edit-ch]');
    if (card) return channelForm(project.channels.find(x => x.id === card.dataset.editCh));
});


// ---- right-click a channel on the sheet ---------------------------------------
// Swap it with another channel, mark its strand bad, patch / unpatch an end,
// and at a barrel change which fiber runs into either side of it.
function channelMenu(id, le, strand, x, y) {
    const ch = project.channels.find(v => v.id === id);
    if (!ch) return closePop();
    const asg = result.assignments[ch.id];
    const c = project.cables.find(v => v.id === (asg ? asg.cableId : ch.cableId));
    const strands = asg ? asg.strands : (ch.assigned || []);
    const ends = le ? [le] : ['a', 'b'];
    const endName = e => (endLocation(project, result, ch, e) && locName(endLocation(project, result, ch, e))) || (e === 'a' ? 'end A' : 'end B');
    const bad = new Set(((c && c.bad) || []).map(Number));
    const items = [];
    const mates = project.channels.filter(v => v !== ch && (v.strands || 1) === (ch.strands || 1));
    items.push({ label: 'Swap with', sub: mates.map(v => { const k = project.cables.find(z => z.id === v.cableId); return { label: `${v.name || 'Channel'} · ${k ? k.name : '?'} ${(v.assigned || []).join(', ')}`, run: () => swapChannels(ch.id, v.id) }; }) });
    items.push({ label: 'Mark bad', sub: c ? (strand ? [strand] : strands).map(s => ({ label: `${bad.has(s) ? 'Mark good' : 'Mark bad'}: ${strandName(s, c)}`, run: () => toggleBad(c, s, x, y) })) : [] });
    const patchSub = (want) => ends.filter(e => endPatched(ch, e) === want).map(e => ({ label: endName(e), run: () => {
        const part = joinedEnd(project, result, ch, e);
        applyPatch(ch, { [patchKey(e)]: !want, by: me });
        if (part) applyPatch(part.ch, { [patchKey(part.le)]: !want, by: me });
        toast(`${ch.name} ${want ? 'unpatched' : 'patched'} at ${endName(e)}.`);
        changed();
    } }));
    items.push({ label: 'Patch', sub: patchSub(false) });
    items.push({ label: 'Unpatch', sub: patchSub(true) });
    const barSub = [];
    for (const e of ends) {
        const j = joinedEnd(project, result, ch, e);
        if (!j && !ch[e + 'Barrel']) continue;
        barSub.push({ label: `Fiber at ${endName(e)}${j ? ' (this side)' : ''}…`, run: () => strandPicker(ch.id, x, y) });
        if (j) barSub.push({ label: `Fiber at ${endName(e)} (${j.ch.name || 'other side'})…`, run: () => strandPicker(j.ch.id, x, y) });
    }
    if (barSub.length) items.push({ label: 'Barrel: swap fiber', sub: barSub });
    items.push({ sep: true }, { label: 'Edit channel…', run: () => channelForm(ch) }, { label: 'Strand picker…', run: () => strandPicker(ch.id, x, y) });
    const acts = [];
    const li = it => {
        if (it.sep) return '<li class="sep"></li>';
        if (it.sub) return `<li class="${it.sub.length ? 'has' : 'off'}">${esc(it.label)}<ul class="sub">${it.sub.map(z => { acts.push(z.run); return `<li data-a="${acts.length - 1}">${esc(z.label)}</li>`; }).join('')}</ul></li>`;
        acts.push(it.run); return `<li data-a="${acts.length - 1}">${esc(it.label)}</li>`;
    };
    const html = `<div class="ctx-h">${esc(ch.name || 'Channel')}${le ? ' · ' + esc(endName(le)) : ''}</div><ul>${items.map(li).join('')}</ul>`;
    popAt(x, y, html, root => {
        root.classList.add('ctx');
        root.addEventListener('mouseover', e => {
            const sub = e.target.closest('li.has > .sub, li.has');
            const u = sub && (sub.matches('.sub') ? sub : sub.querySelector('.sub'));
            if (!u) return;
            u.classList.remove('left'); u.style.top = '';
            const r = u.getBoundingClientRect();
            if (r.right > innerWidth - 4) u.classList.add('left');
            if (r.bottom > innerHeight - 4) u.style.top = `${innerHeight - 4 - r.bottom}px`;
        });
        root.addEventListener('click', e => {
            const li = e.target.closest('li[data-a]'); if (!li) return;
            closePop(); acts[+li.dataset.a]();
        });
    });
}
$('#view').addEventListener('contextmenu', e => {
    if (!e.target.closest || e.target.closest('input')) return;
    const t = e.target.closest('.dg [data-ch], tr[data-pick], tr[data-strand][data-ch]');
    if (!t || !t.dataset.ch && !t.dataset.pick) return;
    e.preventDefault();
    channelMenu(t.dataset.ch || t.dataset.pick, t.dataset.le || '', t.dataset.strand ? +t.dataset.strand : 0, e.clientX, e.clientY);
});

// ---- drag a channel ---------------------------------------------------------
let dragId = null;
$('#view').addEventListener('dragstart', e => {
    const el = e.target.closest && e.target.closest('[data-ch][draggable]');
    if (!el) return;
    dragId = el.dataset.ch;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
    $$(`#view [data-ch="${CSS.escape(dragId)}"]`).forEach(x => x.classList.add('dragging'));
});
$('#view').addEventListener('dragend', () => {
    dragId = null;
    $$('#view .dragging, #view .drop').forEach(x => x.classList.remove('dragging', 'drop'));
});
// A channel can be dropped on another channel (they swap) or on a free strand:
// a spare line on the drawing, or a free row on the strand map (it moves).
const dropTarget = e => {
    if (!dragId) return null;
    const el = e.target.closest && e.target.closest('[data-ch], [data-spare], tr[data-cable]');
    if (!el || el.dataset.ch === dragId) return null;
    if (!el.dataset.ch && el.classList.contains('bad')) return null;
    return el;
};
// every cell that belongs to the same target lights up together
const dropGroup = el => el.dataset.ch ? $$(`#view [data-ch="${CSS.escape(el.dataset.ch)}"]`)
    : el.dataset.spare ? $$(`#view [data-spare="${CSS.escape(el.dataset.spare)}"]`) : [el];
$('#view').addEventListener('dragover', e => {
    const el = dropTarget(e);
    const keep = el ? new Set(dropGroup(el)) : new Set();
    $$('#view .drop').forEach(x => { if (!keep.has(x)) x.classList.remove('drop'); });
    if (!el) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    keep.forEach(x => x.classList.add('drop'));
});
$('#view').addEventListener('drop', e => {
    const el = dropTarget(e);
    if (!el) return;
    e.preventDefault();
    const id = dragId;
    dragId = null;
    $$('#view .dragging, #view .drop').forEach(x => x.classList.remove('dragging', 'drop'));
    if (el.dataset.ch) swapChannels(id, el.dataset.ch);
    else if (el.dataset.spare) { const [cid, st] = el.dataset.spare.split(':'); moveChannel(id, cid, +st); }
    else moveChannel(id, el.dataset.cable, +el.dataset.strand);
});

// ---- left page bar ---------------------------------------------------------
// One button per sheet, then the strand map and issues. Tapping a sheet jumps
// to it; the one on screen stays lit as the drawing scrolls. Folds to a thin
// rail of numbers.
function sheetList() {
    let root = $('#view');
    if (tab !== 'diagram') {
        root = document.createElement('div');
        root.innerHTML = renderDiagram(project, result, { all: localGet('ofp.onlyConnected', '0') !== '1' });
    }
    return [...root.querySelectorAll('.sheet')].map((sh, i) => {
        const kind = (sh.querySelector('.tb-sub')?.textContent || '').trim();
        const title = (sh.querySelector('.tb-title')?.textContent || '').trim();
        const num = (sh.querySelector('.tb-num b')?.textContent || String(i + 1)).trim();
        const types = [...new Set([...sh.querySelectorAll('.pill')].map(p => p.querySelectorAll('.pl')[1]?.textContent.trim()).filter(Boolean))];
        const label = /fiber/i.test(kind) || !kind ? title : `${kind} · ${title}`;
        return { i, num, label, sub: types.join(' + ') };
    });
}
function renderSide() {
    const side = $('#side');
    if (!side || !project) return;
    const folded = localGet('ofp.sideFolded', '0') === '1';
    side.classList.toggle('folded', folded);
    const sheets = sheetList();
    const errs = result.problems.filter(p => p.level !== 'warn').length;
    const badge = result.problems.length ? `<span class="badge" style="${errs ? '' : 'background:#9a6a00'}">${result.problems.length}</span>` : '';
    side.innerHTML = `<div class="sd-head"><h4>RUNS</h4><button class="sd-fold" title="${folded ? 'Show the page names' : 'Fold this bar away'}">${folded ? '»' : '«'}</button></div>`
        + sheets.map(x => `<button class="sd-t" data-sheet="${x.i}" title="${esc(x.label)}"><span class="n">${esc(x.num)}</span><span class="sd-l">${esc(x.label)}${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span></button>`).join('')
        + `<h4 class="sd-other">INFO</h4>`
        + `<button class="sd-t other${tab === 'plan' ? ' on' : ''}" data-go="plan" title="Plan mode: the show as nodes (4)"><span class="n">◈</span><span class="sd-l">BACK TO NODE GRAPH</span></button>`
        + `<button class="sd-t other${tab === 'map' ? ' on' : ''}" data-go="map" title="Strand map"><span class="n">≡</span><span class="sd-l">STRAND MAP</span></button>`
        + `<button class="sd-t other${tab === 'issues' ? ' on' : ''}" data-go="issues" title="Issues"><span class="n">!</span><span class="sd-l">ISSUES${badge}</span></button>`;
    markSheet();
}
// light the sheet that fills most of the view
function markSheet() {
    const btns = $$('#side .sd-t[data-sheet]');
    btns.forEach(b => b.classList.remove('on'));
    if (tab !== 'diagram') return;
    const v = $('#view'), vr = v.getBoundingClientRect();
    let best = -1, most = 0;
    $$('#view .sheet').forEach((sh, i) => {
        const r = sh.getBoundingClientRect();
        const seen = Math.min(r.bottom, vr.bottom) - Math.max(r.top, vr.top);
        if (seen > most) { most = seen; best = i; }
    });
    const b = btns[best];
    if (b) b.classList.add('on');
}
function jumpToSheet(i) {
    const go = () => {
        const sh = $$('#view .sheet')[i];
        if (!sh) return;
        const v = $('#view');
        v.scrollTo({ top: v.scrollTop + sh.getBoundingClientRect().top - v.getBoundingClientRect().top - 12 });
        markSheet();
    };
    if (tab !== 'diagram') { tab = 'diagram'; localSet('ofp.tab', tab); renderView(); $('#view').scrollTop = 0; requestAnimationFrame(() => requestAnimationFrame(go)); }
    else go();
}
$('#side').addEventListener('click', e => {
    if (e.target.closest('.sd-fold')) {
        localSet('ofp.sideFolded', localGet('ofp.sideFolded', '0') === '1' ? '0' : '1');
        renderSide();
        // the sheets are now a different width: redraw their fan lines
        requestAnimationFrame(() => drawFans($('#view')));
        return;
    }
    const s = e.target.closest('[data-sheet]');
    if (s) return jumpToSheet(+s.dataset.sheet);
    const g = e.target.closest('[data-go]');
    if (g) showTab(g.dataset.go);
});
let markTimer = null;
$('#view').addEventListener('scroll', () => { if (markTimer) return; markTimer = requestAnimationFrame(() => { markTimer = null; markSheet(); }); }, { passive: true });
// print on the show's paper: the page size and the sheet's size in inches
function paperStyle() {
    const z = sheetOf(project);
    let st = document.getElementById('paper-size');
    if (!st) { st = document.createElement('style'); st.id = 'paper-size'; document.head.appendChild(st); }
    st.textContent = `@media print { @page { size: ${z.w}in ${z.h}in; margin: 0; } .sheet { width: ${z.w}in !important; height: ${z.h}in !important; }${localGet('ofp.printBW', '0') === '1' ? ' .sheet { filter: grayscale(1); }' : ''} }`;
}
window.addEventListener('beforeprint', paperStyle);
// PRINT / PDF asks first: which paper, every strand or only the connected ones, colour or black and white.
function printForm() {
    if (!project) return;
    const z = sheetOf(project), only = localGet('ofp.onlyConnected', '0') === '1', bw = localGet('ofp.printBW', '0') === '1';
    const opt = (v, t, on) => `<option value="${v}"${on ? ' selected' : ''}>${t}</option>`;
    const html = `<label class="f"><span>Paper</span><select name="sheetSize">${Object.entries(SHEET_SIZES).map(([k, s]) => opt(k, esc(s.name), z.key === k)).join('')}</select></label>
        <label class="f"><span>Orientation</span><select disabled><option>Landscape</option></select></label>
        <label class="f"><span>Strands</span><select name="only">${opt('0', 'Every strand, spares too', !only)}${opt('1', 'Only connected strands', only)}</select></label>
        <label class="f"><span>Colour</span><select name="bw">${opt('0', 'Colour', !bw)}${opt('1', 'Black and white', bw)}</select></label>
        <p class="full caption" style="margin:0;color:#aaa">Type prints the same size on every paper, so a bigger sheet holds more. In the next window choose Save as PDF, or a printer, and the same paper size.</p>`;
    openModal('Print / PDF', html, root => {
        const size = root.querySelector('[name=sheetSize]').value;
        localSet('ofp.onlyConnected', root.querySelector('[name=only]').value);
        localSet('ofp.printBW', root.querySelector('[name=bw]').value);
        if (size !== sheetOf(project).key) { project.sheetSize = size; changed(); }
        setTimeout(() => { paperStyle(); window.print(); }, 150);
    });
    $('#modal-ok').textContent = 'Print / PDF';
}
$('#btn-print').onclick = () => printForm();
$('#btn-plan').onclick = () => showTab('plan');
$('#btn-paper').onclick = () => showTab('diagram');
// Printing draws every sheet, the strand maps in their printed form.
window.addEventListener('beforeprint', () => {
    if (!project) return;
    $('#view').innerHTML = renderDiagram(project, result, { all: localGet('ofp.onlyConnected', '0') !== '1' }) + renderStrandMap(project, result);
    drawFans($('#view'));
});
let fanTimer = null;
window.addEventListener('resize', () => { clearTimeout(fanTimer); fanTimer = setTimeout(() => drawFans($('#view')), 60); });
window.addEventListener('afterprint', () => renderView());
document.addEventListener('toggle', e => {
    if (e.target.classList?.contains('tbfields')) localSet('ofp.tbopen', e.target.open ? '1' : ''); }, true);

$('#btn-undo').onclick = () => undo();
$('#btn-redo').onclick = () => redo();
$('#btn-keys').onclick = () => keysForm();

// ---- patch mode --------------------------------------------------------------
// Pick a fiber, pick your end, step through that end's patches (patchui.js,
// shared with the phone page). Each end is checked off on its own side.
let patchUi = null, patchQr = false;
function openPatch() {
    if (!project) return;
    closePop(); closeModal();
    const el = $('#patch');
    if (!patchUi) {
        el.innerHTML = '<div class="pm"><div id="pm-qr"></div><div id="pm-root"></div></div>';
        patchUi = mountPatch($('#pm-root'), {
            project: () => project, result: () => result, key: 'ofp.pm',
            close: closePatch,
            extraNav: () => '<button data-pu="qr" title="Patch from a phone on the same network">📱 Phone</button>',
            hint: '← → move · Enter marks this end patched · Esc closes',
            save: (id, body, quiet) => {
                const ch = project.channels.find(x => x.id === id);
                if (!ch) return;
                applyPatch(ch, { ...body, by: me });
                changed();
                if (!quiet) patchUi.draw();
            },
        });
        el.addEventListener('click', e => {
            if (e.target === el) return closePatch();
            if (e.target.closest('[data-pu="qr"]')) { patchQr = !patchQr; drawQr(); }
        });
    }
    el.hidden = false;
    drawQr();
    patchUi.draw();
    setTimeout(() => $('#pm-root button')?.focus(), 0);
}
function closePatch() { $('#patch').hidden = true; }
function drawPatch() { if (patchUi && !$('#patch').hidden && !patchUi.typing()) patchUi.draw(); }
// A QR code to patch mode on a phone, made right here so it works on a show
// network with no internet.
function drawQr() {
    const box = $('#pm-qr');
    if (!box) return;
    if (!patchQr) { box.innerHTML = ''; return; }
    const url = `${phoneBase}/patch`;
    let svg = '';
    try { const q = window.qrcode(0, 'M'); q.addData(url); q.make(); svg = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true }); }
    catch { svg = ''; }
    box.innerHTML = `<div class="pm-qr">${svg}<div><b>Patch from your phone</b><p>Scan with the phone's camera. It must be on the same network as this computer.
        Each person picks a fiber and the end they're at; their checkmarks show up here and on every other phone as they go.</p>
        <a href="${esc(url)}" target="_blank">${esc(url)}</a></div></div>`;
}
$('#btn-patch').onclick = () => openPatch();

// ---- keyboard shortcuts ---------------------------------------------------------
const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = mac ? '⌘' : 'Ctrl';
const KEYS = [
    [[MOD, 'Z'], 'Undo'],
    [mac ? ['⇧', '⌘', 'Z'] : ['Ctrl', 'Y'], 'Redo'],
    [[MOD, 'S'], 'Save now (every change also saves itself)'],
    [[MOD, 'P'], 'Print / PDF'],
    [['1'], 'Diagram'], [['2'], 'Strand map'], [['3'], 'Issues'], [['4'], 'Node graph (main screen)'],
    [['P'], 'Patch mode'],
    [['?'], 'This list'],
    [['Esc'], 'Close a window or popup'],
];
function keysForm() {
    openModal('Keyboard shortcuts', `<table class="keys">${KEYS.map(([k, what]) =>
        `<tr><td>${k.map(x => `<kbd>${esc(x)}</kbd>`).join(' ')}</td><td>${esc(what)}</td></tr>`).join('')}</table>`, null);
    $('#modal-ok').textContent = 'Close';
    $('#modal-cancel').hidden = true;
    $('#modal-ok').focus();
}
const typing = el => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
function showTab(name) {
    const moved = name !== tab;
    tab = name; localSet('ofp.tab', tab);
    renderView();
    // a different page starts at its top, not where the last one was scrolled
    if (moved) $('#view').scrollTop = 0;
}
// The Mac app's Edit menu calls this, so ⌘Z undoes typing in a box and
// undoes the show everywhere else.
window.eicEdit = what => {
    if (typing(document.activeElement)) return document.execCommand(what);
    what === 'undo' ? undo() : redo();
};
document.addEventListener('keydown', e => {
    if (!project || e.defaultPrevented) return;
    if (!$('#patch').hidden) { if (e.key === 'Escape') closePatch(); return; }
    const mod = mac ? e.metaKey : e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && !e.altKey) {
        if (k === 's') { e.preventDefault(); save(); return; }
        if (k === 'p') { e.preventDefault(); $('#btn-print').click(); return; }
        if (typing(e.target)) return;  // the text box undoes its own typing
        if (k === 'z' || k === 'y') {
            if ($('#modal-back').classList.contains('open')) return;
            e.preventDefault();
            (k === 'y' || e.shiftKey) ? redo() : undo();
        }
        return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || $('#modal-back').classList.contains('open')) return;
    const act = {
        '1': () => showTab('diagram'), '2': () => showTab('map'), '3': () => showTab('issues'), '4': () => showTab('plan'),
        p: () => openPatch(),
        '?': () => keysForm(),
    }[e.key === '?' ? '?' : k];
    if (act) { e.preventDefault(); closePop(); act(); }
});
$('#project-select').onchange = e => openProject(e.target.value);
$('#btn-new').onclick = async () => {
    const name = prompt('Name of the new show:', 'Untitled show');
    if (name == null) return;
    const p = await api('POST', '/api/projects', { project: emptyProject(name || 'Untitled show') });
    await loadProjects(p.id);
    locationsForm(true);
};
$('#btn-add-fiber').onclick = () => fiberQuickForm();
$('#btn-add-signal').onclick = () => (project.cables.length || project.locations.length > 1 ? quickChannelForm() : fiberQuickForm());
$('#btn-locations').onclick = () => locationsForm(!project.locations.length);
$('#btn-show-info').onclick = () => showInfoForm();
$('#btn-fibers').onclick = () => fibersForm();
$('#btn-delete').onclick = async () => {
    if (!confirm(`Delete "${project.name}"? It moves to the data/trash folder.`)) return;
    await api('DELETE', `/api/projects/${project.id}`);
    project = null;
    await loadProjects();
};
$('#btn-export').onclick = () => {
    const out = { ...project }; delete out.id; delete out.rev;
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(project.name || 'fiber-plan').replace(/[^\w\- ]+/g, '')}.fiber.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('#btn-import').onclick = () => $('#import-file').click();
$('#import-file').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
        const data = JSON.parse(await f.text());
        if (!Array.isArray(data.cables) || !(Array.isArray(data.channels) || Array.isArray(data.links))) throw new Error('not an Open EIC file');
        const p = await api('POST', '/api/projects', { project: data });
        await loadProjects(p.id);
        toast(`Imported "${data.name}".`);
    } catch (err) { toast(`Could not import: ${err.message}`); }
};

// ---- live link ----------------------------------------------------------------
async function showLan() {
    const info = await api('GET', '/api/info');
    $('#ver').textContent = `v${info.version}`;
    const u = info.urls[0];
    phoneBase = u ? u.url : location.origin;
    $('#lan').innerHTML = `<span class="dot" id="live-dot"></span>` + (u
        ? `Phone view on your network: <a href="${esc(u.url)}/view" target="_blank">${esc(u.url)}/view</a>`
        : `Phone view: <a href="/view" target="_blank">/view</a> (no network found)`);
    $('#live-dot').classList.toggle('on', live);
    $('#lan').title = info.urls.map(x => `${x.iface}: ${x.url}/view`).join('\n');
}
// Who is in the app right now: a green light and a name for each login, beside PATCH MODE.
function showWho(who) {
    chatWho = who || [];
    let el = $('#who');
    if (!el) { el = document.createElement('span'); el.id = 'who'; $('#btn-patch').after(el); }
    const open = el.classList.contains('open');
    el.innerHTML = who.length ? `<button type="button" class="who" title="Who has Open EIC open right now"><i></i>${who.length} online</button>
        <div class="who-list"><h5>OPEN NOW</h5>${who.map(w => `<div><i></i><b>${esc(w.name)}${w.name === me && w.role === myRole ? ' (you)' : ''}${w.n > 1 ? ` ×${w.n}` : ''}</b><em>${esc(w.role)}</em></div>`).join('')}</div>` : '';
    el.classList.toggle('open', open && who.length > 0);
    const b = el.querySelector('button.who');
    if (b) b.onclick = e => { e.stopPropagation(); el.classList.toggle('open'); };
}
// ---- event chat: one conversation per show, in a panel down the right ------------
// Mentions (@Name, @everyone from the admin), reactions, pins and deletes.
const CHAT_REACTIONS = ['👍', '👎', '✅', '❤️', '😂', '👀', '❓'];
let chatMsgs = [], chatFor = '', chatUnread = 0, chatAt = 0, chatWho = [];
const chatOpen = () => document.body.classList.contains('chat-open');
const chatMe = () => me || 'local';
const pingsMe = m => !!m.pings && m.name !== chatMe() && (m.pings.includes('*') || m.pings.includes(`role:${myRole || 'admin'}`) || m.pings.some(p => p.toLowerCase() === chatMe().toLowerCase()));
const chatMuted = () => localGet('ofp.chatMute', '0') === '1';
function chatButton() {
    let b = $('#btn-chat');
    if (!b) {
        b = document.createElement('button'); b.id = 'btn-chat'; b.className = 'btn btn-sm'; b.title = 'Event chat for this show';
        ($('#who') || $('#btn-patch')).after(b);
        b.onclick = () => { document.body.classList.toggle('chat-open'); if (chatOpen()) { chatUnread = 0; chatAt = 0; chatDraw(); chatBottom(); const i = $('#chat-in'); if (i) i.focus(); } chatButton(); };
    }
    b.classList.toggle('unread', chatUnread > 0); b.classList.toggle('pinged', chatAt > 0); chatTitle();
    const pop = $('#chat-pop'); if (pop && !chatUnread) pop.innerHTML = '';
    b.innerHTML = `💬 Chat${chatAt ? ` <b class="chat-n at">@${chatAt}</b>` : ''}${chatUnread ? ` <b class="chat-n">${chatUnread}</b>` : ''}`;
}
const chatAct = async (method, url, body) => { try { await api(method, url, body); } catch (err) { toast(err.message); } };
function chatDraw() {
    let el = $('#chat');
    if (!el) {
        el = document.createElement('aside'); el.id = 'chat'; el.className = 'noprint';
        el.innerHTML = `<header><b>Event chat</b><span id="chat-show"></span><button type="button" id="chat-mute" title="Pop-up when someone @mentions you"></button><button type="button" id="chat-x" title="Close">✕</button></header>
            <div id="chat-pins"></div><div id="chat-list"></div>
            <form id="chat-form"><div id="chat-pic"></div><button type="button" id="chat-clip" title="Attach a picture. You can also paste a screenshot straight into the box">📎</button><input id="chat-file" type="file" accept="image/*" hidden><input id="chat-in" type="text" maxlength="1000" placeholder="Message… @name, or paste a screenshot" autocomplete="off"><button type="submit" class="btn btn-sm">Send</button></form>`;
        document.body.appendChild(el);
        el.querySelector('#chat-x').onclick = () => $('#btn-chat').click();
        el.querySelector('#chat-mute').onclick = () => { localSet('ofp.chatMute', chatMuted() ? '0' : '1'); chatDraw(); };
        el.addEventListener('keydown', e => e.stopPropagation());          // typing here is never a shortcut
        el.querySelector('#chat-form').onsubmit = async e => {
            e.preventDefault();
            const inp = $('#chat-in'), text = inp.value.trim(), image = chatPic;
            if ((!text && !image) || !project) return;
            inp.value = ''; chatSetPic(null);
            try { await api('POST', `/api/projects/${project.id}/chat`, image ? { text, image } : { text }); } catch (err) { inp.value = text; chatSetPic(image); toast(`Not sent: ${err.message}`); }
        };
        // screenshots: paste into the box, drop on the panel, or the paperclip
        const takePic = async file => { try { chatSetPic(await chatShrink(file)); $('#chat-in').focus(); } catch { toast('That picture could not be read.'); } };
        el.addEventListener('paste', e => { const f = [...(e.clipboardData ? e.clipboardData.files : [])].find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); takePic(f); } });
        el.addEventListener('dragover', e => e.preventDefault());
        el.addEventListener('drop', e => { const f = [...(e.dataTransfer ? e.dataTransfer.files : [])].find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); takePic(f); } });
        el.querySelector('#chat-clip').onclick = () => el.querySelector('#chat-file').click();
        el.querySelector('#chat-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) takePic(f); };
        el.querySelector('#chat-pic').onclick = () => chatSetPic(null);
        // type @ and a list pops up above the box: people, then admin / crew / everyone
        const inp = el.querySelector('#chat-in'), menu = document.createElement('div');
        menu.id = 'chat-at'; el.querySelector('#chat-form').appendChild(menu);
        let atSel = 0, atList = [];
        const atToken = () => { const m = inp.value.slice(0, inp.selectionStart).match(/(^|\s)@([\p{L}\p{N}_.-]*)$/u); return m ? m[2] : null; };
        const atClose = () => { atList = []; menu.classList.remove('open'); };
        const atShow = () => {
            const q = atToken();
            if (q === null) return atClose();
            const seen = new Set(), people = [];
            for (const n of [...chatWho.map(w => w.name), ...chatMsgs.map(m => m.name)]) {
                const k = String(n || '').toLowerCase();
                if (!n || n === 'local' || seen.has(k)) continue;
                seen.add(k); people.push({ v: String(n).replace(/\s+/g, ''), t: n, d: chatWho.some(w => w.name === n) ? 'online' : '' });
            }
            const groups = [{ v: 'admin', t: 'admin', d: 'everyone on the admin login' }, { v: 'crew', t: 'crew', d: 'everyone on the crew login' }, { v: 'everyone', t: 'everyone', d: 'the whole show' }]
                .filter(g => !seen.has(g.v));
            const k = q.toLowerCase();
            atList = [...people, ...groups].filter(o => o.v.toLowerCase().startsWith(k) || o.t.toLowerCase().includes(k)).slice(0, 8);
            if (!atList.length) return atClose();
            atSel = Math.min(atSel, atList.length - 1);
            menu.innerHTML = atList.map((o, i) => `<button type="button" data-i="${i}" class="${i === atSel ? 'on' : ''}"><b>@${esc(o.t)}</b><em>${esc(o.d)}</em></button>`).join('');
            menu.classList.add('open');
        };
        const atPick = i => {
            const o = atList[i]; if (!o) return;
            const pos = inp.selectionStart, head = inp.value.slice(0, pos).replace(/@[\p{L}\p{N}_.-]*$/u, `@${o.v} `);
            inp.value = head + inp.value.slice(pos); inp.setSelectionRange(head.length, head.length);
            atClose(); inp.focus();
        };
        inp.addEventListener('input', () => { atSel = 0; atShow(); });
        inp.addEventListener('click', atShow);
        inp.addEventListener('blur', () => setTimeout(atClose, 150));
        inp.addEventListener('keydown', e => {
            if (!atList.length) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); atSel = (atSel + (e.key === 'ArrowDown' ? 1 : atList.length - 1)) % atList.length; atShow(); }
            else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); atPick(atSel); }
            else if (e.key === 'Escape') { e.preventDefault(); atClose(); }
        });
        menu.addEventListener('mousedown', e => { const b = e.target.closest('[data-i]'); if (b) { e.preventDefault(); atPick(+b.dataset.i); } });
        el.addEventListener('click', e => {
            if (e.target.classList.contains('chat-img')) return chatZoom(e.target.src);
            const m = e.target.closest('[data-cm]'); if (!m || !project) return;
            const id = m.dataset.cm, base = `/api/projects/${project.id}/chat/${id}`, b = e.target.closest('[data-ca]');
            if (!b) return;
            const a = b.dataset.ca;
            if (a === 'menu') { el.querySelectorAll('.chat-pick.open').forEach(x => x !== m.querySelector('.chat-pick') && x.classList.remove('open')); m.querySelector('.chat-pick').classList.toggle('open'); }
            if (a === 'react') chatAct('POST', `${base}/react`, { emoji: b.dataset.e });
            if (a === 'pin') chatAct('POST', `${base}/pin`, { on: b.dataset.on === '1' });
            if (a === 'del' && confirm('Delete this message? Its text is not kept.')) chatAct('DELETE', base);
            if (a === 'goto') { const t = $(`#chat-list [data-cm="${CSS.escape(id)}"]`); if (t) { t.scrollIntoView({ block: 'center' }); t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 1200); } }
        });
    }
    $('#chat-show').textContent = project ? project.name || '' : '';
    $('#chat-mute').textContent = chatMuted() ? '🔕' : '🔔';
    const day = t => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const time = t => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    // text is escaped first; only then are the @names it pinged made bold
    const body = m => esc(m.text).replace(/@([\p{L}\p{N}_.-]{1,40})/gu, (w, n) => {
        const k = n.toLowerCase(), hit = (m.pings || []).some(p => p === '*' ? ['everyone', 'all', 'here'].includes(k) : p.startsWith('role:') ? p.slice(5) === k : (p.replace(/\s+/g, '').toLowerCase() === k || p.split(/\s+/)[0].toLowerCase() === k));
        return hit ? `<b class="at">${w}</b>` : w;
    });
    const admin = myRole === 'admin' || !me;
    const pins = chatMsgs.filter(m => m.pinned && !m.deleted);
    $('#chat-pins').innerHTML = pins.length ? `<h5>📌 PINNED</h5>${pins.map(m => `<div data-cm="${esc(m.id)}"><button type="button" data-ca="goto"><b>${esc(m.name)}</b> ${esc(m.text ? m.text.slice(0, 90) : '📷 Picture')}</button></div>`).join('')}` : '';
    let last = '';
    $('#chat-list').innerHTML = chatMsgs.length ? chatMsgs.map(m => {
        const d = day(m.t), head = d !== last ? `<div class="chat-day">${esc(d)}</div>` : ''; last = d;
        const mine = m.name === chatMe() && (!me || m.role === myRole);
        if (m.deleted) return `${head}<div class="chat-m gone${mine ? ' mine' : ''}"><div class="chat-who"><b>${esc(m.name || '?')}</b> <span>${esc(time(m.t))}</span></div><div class="chat-t">Message deleted</div></div>`;
        const rx = Object.entries(m.reactions || {}).map(([e, who]) => `<button type="button" class="chat-rx${who.includes(chatMe()) ? ' on' : ''}" data-ca="react" data-e="${esc(e)}" title="${esc(who.join(', '))}">${esc(e)} ${who.length}</button>`).join('');
        return `${head}<div class="chat-m${mine ? ' mine' : ''}${pingsMe(m) ? ' ping' : ''}" data-cm="${esc(m.id)}">
            <div class="chat-who"><b>${esc(m.name || '?')}</b>${m.role ? ` <em>${esc(m.role)}</em>` : ''} <span>${esc(time(m.t))}</span>${m.pinned ? ' 📌' : ''}<button type="button" class="chat-more" data-ca="menu" title="React, pin or delete">🙂</button></div>
            ${m.img ? `<img class="chat-img" src="/api/projects/${esc(project.id)}/chat/img/${esc(m.id)}" alt="Picture from ${esc(m.name || '')}" title="Click to enlarge" loading="lazy">` : ''}${m.text ? `<div class="chat-t">${body(m)}</div>` : ''}${rx ? `<div class="chat-rxs">${rx}</div>` : ''}
            <div class="chat-pick">${CHAT_REACTIONS.map(e => `<button type="button" data-ca="react" data-e="${e}">${e}</button>`).join('')}${admin ? `<button type="button" data-ca="pin" data-on="${m.pinned ? '0' : '1'}">${m.pinned ? 'Unpin' : '📌 Pin'}</button>` : ''}${mine || admin ? '<button type="button" data-ca="del">🗑 Delete</button>' : ''}</div></div>`;
    }).join('') : '<div class="chat-empty">No messages yet. Say hello. Type @ and a name to ping someone.</div>';
}
const chatBottom = () => { const l = $('#chat-list'); if (l) { l.scrollTop = l.scrollHeight; l.querySelectorAll('img.chat-img').forEach(i => { if (!i.complete) i.addEventListener('load', () => { l.scrollTop = l.scrollHeight; }, { once: true }); }); } };
// a picture waiting to be sent: shrunk in the browser to a JPEG no wider than 1800 px
let chatPic = null;
function chatSetPic(data) {
    chatPic = data || null;
    const p = $('#chat-pic'); if (!p) return;
    p.innerHTML = chatPic ? `<img src="${chatPic}" alt=""><span>Picture attached · click to remove</span>` : '';
}
async function chatShrink(file) {
    const bmp = await createImageBitmap(file), k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    let q = 0.85, out = c.toDataURL('image/jpeg', q);
    while (out.length > 2.6e6 && q > 0.4) { q -= 0.15; out = c.toDataURL('image/jpeg', q); }
    return out;
}
function chatZoom(src) {
    let z = $('#chat-zoom');
    if (!z) { z = document.createElement('div'); z.id = 'chat-zoom'; z.className = 'noprint'; z.title = 'Click to close'; document.body.appendChild(z); z.onclick = () => z.classList.remove('open'); }
    z.innerHTML = ''; const i = document.createElement('img'); i.src = src; z.appendChild(i); z.classList.add('open');
}
document.addEventListener('keydown', e => { const z = $('#chat-zoom'); if (e.key === 'Escape' && z && z.classList.contains('open')) { z.classList.remove('open'); e.stopPropagation(); } }, true);
// being told about a new message: a card in the corner, a sound, a pulsing Chat
// button and a count in the tab title. The bell in the chat silences card and sound.
function chatBeep(ping) {
    try {
        const A = chatBeep.a || (chatBeep.a = new (window.AudioContext || window.webkitAudioContext)());
        if (A.state === 'suspended') A.resume();
        (ping ? [880, 1175, 1568] : [784, 1047]).forEach((f, i) => {
            const o = A.createOscillator(), g = A.createGain(), t = A.currentTime + i * 0.13;
            o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(A.destination);
            g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(ping ? 0.3 : 0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
            o.start(t); o.stop(t + 0.25);
        });
    } catch { /* no sound on this device */ }
}
function chatPop(msg, ping) {
    let box = $('#chat-pop');
    if (!box) { box = document.createElement('div'); box.id = 'chat-pop'; box.className = 'noprint'; document.body.appendChild(box); }
    const c = document.createElement('div'); c.className = `chat-card${ping ? ' ping' : ''}`;
    c.innerHTML = `<button type="button" class="chat-card-x" title="Dismiss">✕</button><h6>${ping ? '🔔 ' : '💬 '}${esc(msg.name || '?')}${ping ? ' mentioned you' : ''}</h6><p>${esc(msg.text ? msg.text.slice(0, 160) : '📷 sent a picture')}</p><em>Click to open the chat</em>`;
    c.onclick = e => { c.remove(); if (!e.target.classList.contains('chat-card-x') && !chatOpen()) $('#btn-chat').click(); };
    box.appendChild(c);
    while (box.children.length > 4) box.firstChild.remove();
    if (!ping) setTimeout(() => c.remove(), 9000);       // a mention stays until it is clicked
}
function chatTitle() { const n = chatUnread; document.title = (n ? `(${n}) ` : '') + document.title.replace(/^\(\d+\) /, ''); }
document.addEventListener('visibilitychange', () => { if (!document.hidden && chatOpen()) { chatUnread = 0; chatAt = 0; chatButton(); } });
async function chatLoad() {
    if (!project || location.pathname.startsWith('/tutorial')) return;
    chatFor = project.id; chatUnread = 0; chatAt = 0;
    try { chatMsgs = await api('GET', `/api/projects/${project.id}/chat`); } catch { chatMsgs = []; }
    chatButton(); if (chatOpen()) { chatDraw(); chatBottom(); }
}
function chatGot(msg, op) {
    if (!msg || !project || chatFor !== project.id) return;
    const i = chatMsgs.findIndex(m => m.id === msg.id);
    if (i >= 0) { chatMsgs[i] = msg; if (chatOpen()) chatDraw(); return; }       // a reaction, pin or delete
    if (op === 'update') return;
    chatMsgs.push(msg);
    const mine = msg.name === chatMe() && (!me || msg.role === myRole), seen = chatOpen() && !document.hidden;
    if (chatOpen()) { chatDraw(); chatBottom(); }
    if (mine) return;
    if (!seen) { chatUnread += 1; if (pingsMe(msg)) chatAt += 1; chatButton(); }
    if (!chatMuted() && (!seen || pingsMe(msg))) { chatBeep(pingsMe(msg)); if (!seen) chatPop(msg, pingsMe(msg)); }
}
let live = false, phoneBase = location.origin;
// the signed-in name, for 'patched by'
let me = '', myRole = '';
fetch('/api/auth/session', { cache: 'no-store' }).then(r => r.json()).then(s => { if (s && s.enabled && s.name) { me = s.name; myRole = s.role; } }).catch(() => {});
document.addEventListener('click', e => { const w = $('#who'); if (w && !w.contains(e.target)) w.classList.remove('open'); });
function listen() {
    const es = new EventSource('/events');
    es.onopen = () => { live = true; $('#live-dot')?.classList.add('on'); };
    es.onerror = () => { live = false; $('#live-dot')?.classList.remove('on'); };
    es.onmessage = async ev => {
        const m = JSON.parse(ev.data);
        // a show added, renamed or deleted elsewhere: refresh the list, stay put
        if (m.type === 'projects') await refreshShowList();
        if (m.type === 'presence') showWho(m.who || []);
        if (m.type === 'chat' && project && m.id === project.id) chatGot(m.msg, m.op);
        // the admin opened another show: the crew's screen goes with it
        if (m.type === 'active' && follower && m.activeId && (!project || m.activeId !== project.id)) {
            if (saveTimer) await save();          // what they were typing is kept first
            await refreshShowList();
            $('#project-select').value = m.activeId;
            await openProject(m.activeId);
            toast('The admin opened another show.');
        }
        if (m.type === 'project' && project && m.id === project.id && m.clientId !== clientId && m.rev > (project.rev || 0)) pullRemote(m.id, m.rev);
    };
}
// Someone else saved the show: fetch it once and redraw once. A burst of saves (a box being
// dragged) makes one fetch for the newest, not a fetch and a full redraw for each.
let pulling = false, pullAgain = null;
async function pullRemote(id, rev) {
    if (pulling) { pullAgain = { id, rev: Math.max(rev, pullAgain && pullAgain.id === id ? pullAgain.rev : 0) }; return; }
    pulling = true;
    try {
        const fresh = await api('GET', `/api/projects/${id}`);
        if (project && project.id === id && fresh.rev > (project.rev || 0)) {
            project = fresh;
            if (past.length) clientLog('history-reset', `Someone else saved this show; ${past.length} undo steps cleared`);
            recompute(); resetHistory(); renderAll(); drawPatch();
        }
    } catch { /* the next save tells us again */ }
    pulling = false;
    const again = pullAgain; pullAgain = null;
    if (again && project && project.id === again.id && again.rev > (project.rev || 0)) pullRemote(again.id, again.rev);
}

// ---- demo -------------------------------------------------------------------
function fillDemo() {
    const L = n => ({ id: uid(), name: n, where: '' });
    const shed = L('Camera shed'), truck = L('Truck'), foh = L('FOH');
    project.locations.push(shed, truck, foh);
    const cab = (name, strands, from, to, extra = {}) => ({ id: uid(), name, kind: 'tac', strands, mode: 'SM', grade: 'OS2',
        length: 500, unit: 'ft', connA: 'LC duplex', connB: '', fromLoc: from.id, toLoc: to.id, labels: 'colors', subunits: false, bad: [], ...extra });
    project.cables.push(cab('TAC 24 Red', 24, shed, truck, { notes: 'Red jacket' }),
        cab('TAC 24 Green', 24, shed, truck, { notes: 'Green jacket', bad: [5] }),
        cab('TAC 12', 12, foh, truck, { length: 300 }));
    const [red, , t12] = project.cables;
    const ch = (name, type, cable, aName, aPort, bName, bPort) => {
        const t = channelTypeOf(type);
        return { id: uid(), name, type, strands: t.strands, flow: t.flow, cableId: cable.id, aName, aPort, bName, bPort, assigned: [] };
    };
    project.channels.push(
        ...[1, 2, 3].map(i => ch(`Cam ${i}`, 'camera', red, `CCU ${i}`, 'Fiber', `Base station ${i}`, 'Fiber')),
        ch('Network', 'network', red, 'Shed switch', 'SFP 1', 'Core switch', 'SFP 1'),
        ch('Program return', 'sdi', red, 'Shed monitor', 'In', 'Program out', 'Out'),
        ch('Network', 'network', t12, 'FOH switch', 'SFP 1', 'Core switch', 'SFP 2'),
        ch('Dante pri', 'dante', t12, 'Dante FOH', 'SFP A', 'Dante truck', 'SFP A'),
    );
    project.channels[4].flow = 'b2a';
    project.name = project.name === 'Untitled show' ? 'Demo show' : project.name;
    changed();
}

// ---- start -------------------------------------------------------------------
showLan().catch(() => {});
listen();
loadProjects().catch(e => { $('#view').innerHTML = `<div class="empty">Could not reach the server: ${esc(e.message)}</div>`; });
