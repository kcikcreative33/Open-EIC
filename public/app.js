// Open EIC - the editor.
import {
    applyPatch, endPatched, inputEnd,
    CABLE_KINDS, CONNECTORS, MODES, GRADES, CHANNEL_TYPES, FLOWS, kindOf, channelTypeOf,
    autoAssign, migrateToChannels, connectorAt, converterText, endLocation, barrelNames, strandName, swatchHTML, cableTitle, connectorText, lengthText, esc, emptyProject,
} from './shared.js';
import { renderDiagram, renderStrandMap, drawFans } from './render.js';
import { mountPatch } from './patchui.js';
import {
    PORT_DIRS, PORT_COLORS, PORT_COLOR_HEX, CATEGORIES, placeDevice, matchPorts, makeRun, runEnds, usedPorts, compatible, mirrorName, portLabel, farName, sideOf, otherSide, runSides, nameSide, tidyPort, tidyPorts, firstOfPairs, categoryLabel,
    syncFibers, migrateDevices, deviceStrands, portStrands, rangeText,
} from './devices.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const uid = () => Math.random().toString(36).slice(2, 10);
const clientId = uid();

let project = null;
let result = { assignments: {}, problems: [], usage: {} };
let tab = localGet('ofp.tab', 'diagram');
const folded = new Set(JSON.parse(localGet('ofp.folded', '[]')));

function localGet(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } }
function localSet(k, v) { try { localStorage.setItem(k, v); } catch { /* private window */ } }

// ---- server -------------------------------------------------------------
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
    } catch (e) { saving = false; dirty = true; saveState(e.message); toast(`Not saved: ${e.message}`); }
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
    if (!project || !from.length) return toast(`Nothing to ${what}.`);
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
    t.textContent = msg; t.style.display = 'block';
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.style.display = 'none'; }, 3200);
}

// Works out the strands and writes them back onto each channel, so a
// channel keeps its strands from then on and only moves when it must.
function recompute() {
    if (!project) return;
    for (const k of ['locations', 'cables', 'channels', 'racks', 'runs']) project[k] = project[k] || [];
    const runProblems = syncFibers(project, { locName, uid });
    result = autoAssign(project);
    for (const pr of runProblems) {
        const ch = project.channels.find(x => x.runId === pr.runId);
        if (!ch) continue;
        if (pr.level !== 'warn') result.problems = result.problems.filter(x => x.linkId !== ch.id);
        result.problems.push({ linkId: ch.id, msg: pr.msg, level: pr.level });
    }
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
async function loadProjects(selectId) {
    const list = await api('GET', '/api/projects');
    if (!list.length) {
        const p = await api('POST', '/api/projects', { name: 'Untitled show', project: emptyProject('Untitled show') });
        return loadProjects(p.id);
    }
    const info = await api('GET', '/api/info');
    const id = selectId || info.activeId || list[0].id;
    const sel = $('#project-select');
    sel.innerHTML = list.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    sel.value = id;
    await openProject(id);
}

async function openProject(id) {
    project = await api('GET', `/api/projects/${id}`);
    await api('POST', '/api/active', { id });
    const migrated = migrateToChannels(project);
    const runsMade = migrateDevices(project);
    // Ports that carry a BiDi-only signal are BiDi, their A/B read from the name.
    const tidied = (project.racks || []).filter(r => tidyPorts(r)).map(r => r.name);
    for (const ch of project.channels || []) if (ch.patched) applyPatch(ch, {});
    for (const r of project.racks || []) if (/Camera shed rack$/.test(r.model || '')) r.model = r.model.replace(/ rack$/, '');
    if (tidied.length) setTimeout(() => { save(); toast(`${tidied.join(', ')}: Network and Audio ports set to BiDi, A or B from their names.`); }, 0);
    if (runsMade) setTimeout(() => { save(); toast('Devices now sit at one location: their channels became runs to their far end.'); }, 0);
    recompute();
    resetHistory();
    renderAll();
    saveState();
    if (migrated) { save(); toast('This show was converted to channels: each link is now a channel on its fiber.'); }
}

// ---- sidebar -------------------------------------------------------------
const locName = id => (project.locations.find(l => l.id === id) || {}).name || '—';
const locOptions = (sel, blank = '— location —') =>
    `<option value="">${esc(blank)}</option>` + project.locations.map(l =>
        `<option value="${esc(l.id)}"${l.id === sel ? ' selected' : ''}>${esc(l.name || 'Unnamed')}</option>`).join('');

function panel(key, title, count, body, addLabel) {
    return `<div class="panel${folded.has(key) ? ' folded' : ''}" data-panel="${key}">
        <div class="panel-header"><span class="arrow">▾</span>${esc(title)} <span class="count">${count == null ? '' : count}</span>
        <span class="grow"></span>${addLabel ? `<button class="btn btn-sm" data-add="${key}">+ ${esc(addLabel)}</button>` : ''}</div>
        <div class="panel-content">${body}</div></div>`;
}

function renderSidebar() {
    const p = project;
    const projectBody = `
        <label class="f"><span>Show / project name</span><input type="text" data-proj="name" value="${esc(p.name)}"></label>
        <div class="loc-row" style="grid-template-columns:1fr 1fr">
          <label class="f"><span>Venue</span><input type="text" data-proj="venue" value="${esc(p.venue || '')}"></label>
          <label class="f"><span>Date</span><input type="text" data-proj="date" value="${esc(p.date || '')}" placeholder="e.g. 2026-11-18"></label>
        </div>
        <details class="tbfields"${localGet('ofp.tbopen', '') ? ' open' : ''}><summary class="lbl">Title block</summary>
          ${[['company', 'Company (Property of)'], ['companyLine', 'Company web / phone'], ['designer', 'Designer'], ['projectManager', 'Project manager'],
             ['drafter', 'Drafter'], ['engineer', 'Engineer'], ['revision', 'Revision, e.g. 1.1'], ['sheetPrefix', 'Sheet number prefix, e.g. 3.'], ['notes', 'Notes']]
            .map(([k, label]) => `<label class="f"><span>${label}</span><input type="text" data-proj="${k}" value="${esc(p[k] || '')}"></label>`).join('')}
        </details>
        ${p.locations.length || p.cables.length ? '' : '<button class="btn btn-sm" id="btn-demo">Fill with a demo show</button>'}`;

    const locBody = p.locations.length ? p.locations.map(l => `
        <div class="loc-row" data-loc="${esc(l.id)}">
          <input type="text" data-loc-field="name" value="${esc(l.name)}" placeholder="Name, e.g. Truck">
          <input type="text" data-loc-field="where" value="${esc(l.where || '')}" placeholder="Where, e.g. Dock B">
          <button class="btn btn-icon btn-danger" data-del-loc="${esc(l.id)}" title="Remove">✕</button>
        </div>`).join('') : '<div class="empty">Add the places your fiber runs between: Truck, Shed, FOH, Stage left…</div>';

    const cableBody = p.cables.length ? p.cables.map(c => {
        const used = Object.keys(result.usage[c.id] || {}).length;
        const bad = (c.bad || []).length;
        return `<div class="card" data-edit-cable="${esc(c.id)}">
          <div class="top"><span class="name">${esc(c.name || cableTitle(c))}</span>
            <span class="acts"><button class="btn btn-icon" data-dup-cable="${esc(c.id)}" title="Duplicate">⧉</button>
            <button class="btn btn-icon btn-danger" data-del-cable="${esc(c.id)}" title="Remove">✕</button></span></div>
          <div class="sub">${esc([cableTitle(c), connectorText(c), [MODES[c.mode], c.grade].filter(Boolean).join(' '), lengthText(c)].filter(Boolean).join(' · '))}</div>
          <div class="sub">${esc(locName(c.fromLoc))} ⇄ ${esc(locName(c.toLoc))}</div>
          <div><span class="chip">${used}/${c.strands} used</span> ${bad ? `<span class="chip bad">${bad} bad</span>` : ''} ${c.auto ? `<span class="chip auto" title="Added for the runs between these locations">${c.autoSize === false ? 'Auto, size fixed' : 'Auto'}</span>` : ''}</div>
        </div>`;
    }).join('') : '<div class="empty">Add each fiber run: its type, strand count, mode, ends and length.</div>';

    const chBody = p.cables.length ? p.cables.map(c => {
        const chs = p.channels.filter(x => x.cableId === c.id);
        return `<div class="group-label">${esc(c.name || cableTitle(c))} · ${esc(locName(c.fromLoc))} ⇄ ${esc(locName(c.toLoc))}</div>`
            + (chs.length ? chs.map(chCard).join('') : '<div class="empty">No channels on this fiber yet.</div>');
    }).join('') + (() => {
        const loose = p.channels.filter(x => !p.cables.some(c => c.id === x.cableId));
        return loose.length ? '<div class="group-label">No fiber</div>' + loose.map(chCard).join('') : '';
    })() : '<div class="empty">Add a fiber cable first, then a channel for each signal on it.</div>';

    $('#sidebar').innerHTML =
        panel('project', 'Project', null, projectBody) +
        panel('locations', 'Locations', p.locations.length, locBody, 'Location') +
        panel('racks', 'Devices', (p.racks || []).length, devicesPanelBody(), 'Device') +
        panel('runs', 'Runs', (p.runs || []).length, runsPanelBody()) +
        panel('cables', 'Fiber cables', p.cables.length, cableBody, 'Cable') +
        panel('channels', 'Channels', p.channels.length,
            (p.channels.length ? '<div class="hint">A new channel takes the first free strands on its fiber and keeps them. Drag a channel onto another on the diagram or strand map to swap them. <button class="btn btn-sm" data-repack="1">Re-pack every fiber</button></div>' : '') + chBody, 'Channel');
}

function chCard(ch) {
    const p = project;
    const asg = result.assignments[ch.id];
    const pr = result.problems.find(x => x.linkId === ch.id);
    const c = p.cables.find(x => x.id === ch.cableId);
    const t = channelTypeOf(ch.type);
    const where = asg ? asg.strands.map(s => `<span class="chip">${swatchHTML(s, c)}${esc(strandName(s, c))}</span>`).join(' ') : '';
    const end = (n, port) => [n, port].filter(Boolean).join(' · ');
    const ends = [end(ch.aName, ch.aPort), end(ch.bName, ch.bPort)];
    return `<div class="card ${!asg ? 'err' : pr ? 'warn' : ''}" data-edit-ch="${esc(ch.id)}">
      <div class="top"><span class="name">${esc(ch.name || t.short)}</span>
        <span class="acts"><button class="btn btn-icon" data-dup-ch="${esc(ch.id)}" title="Duplicate">⧉</button>
        <button class="btn btn-icon btn-danger" data-del-ch="${esc(ch.id)}" title="Remove">✕</button></span></div>
      <div class="sub">${esc(t.label)}${ends[0] || ends[1] ? ` · ${esc(ends[0] || '—')} → ${esc(ends[1] || '—')}` : ''}</div>
      <div>${where}</div>
      ${c && (ch.aConv || ch.bConv) ? `<div class="sub">Converter: ${esc([converterText(ch, c, 'a') && `${locName(c.fromLoc)} ${converterText(ch, c, 'a')}`, converterText(ch, c, 'b') && `${locName(c.toLoc)} ${converterText(ch, c, 'b')}`].filter(Boolean).join(' · '))}</div>` : ''}
      ${barrelLine(ch)}
      ${pr ? `<div class="msg ${pr.level === 'warn' ? 'warn' : 'err'}">${esc(pr.msg)}</div>` : ''}
    </div>`;
}

function barrelLine(ch) {
    if (!result.barrels || !result.assignments[ch.id]) return '';
    const parts = ['a', 'b'].map(le => {
        const rows = result.barrels.at(ch.id, le);
        if (!rows.length) return '';
        const r = rows[0], where = locName(r.loc);
        const mine = r.ends[0][0] === ch.id && r.ends[0][1] === le;
        const other = r.kind === 'join' ? (mine ? r.other : r.ch) : null;
        return `${where} ${barrelNames(rows)}${other ? ` → ${other.name || 'channel'}` : ` · ${r.type}`}`;
    }).filter(Boolean);
    return parts.length ? `<div class="sub" style="color:#f2c14e">Barrel: ${esc(parts.join(' · '))}</div>` : '';
}

// ---- main view -------------------------------------------------------------
function renderView() {
    setTimeout(() => { if (pop) { const id = pop.dataset.ch; if (id) $$(`#view [data-ch="${CSS.escape(id)}"]`).forEach(el => el.classList.add('picked')); } }, 0);
    $$('#tabs .tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
    const errs = result.problems.filter(p => p.level !== 'warn').length;
    const issuesTab = $('#tabs .tab[data-tab="issues"]');
    issuesTab.innerHTML = `Issues${result.problems.length ? `<span class="badge" style="${errs ? '' : 'background:#9a6a00'}">${result.problems.length}</span>` : ''}`;
    const v = $('#view');
    if (tab === 'diagram') {
        const onlyConn = localGet('ofp.onlyConnected', '0') === '1';
        v.innerHTML = `<label class="dg-opts noprint"><span><input type="checkbox" id="only-conn"${onlyConn ? ' checked' : ''}> Show only connected</span><span style="color:#909090">Off: every strand of every fiber shows, and a free one can be clicked to add a channel there.</span></label>`
            + (project.channels.length ? '<p class="draw-hint noprint">Click a strand or port to move it, mark it bad or add a barrel there; a fiber\'s label to edit or renumber it, a device to change it. Drag one channel onto another to swap.</p>' : '')
            + renderDiagram(project, result, { all: !onlyConn });
        $('#only-conn').onchange = e => { localSet('ofp.onlyConnected', e.target.checked ? '1' : '0'); renderView(); };
        requestAnimationFrame(() => drawFans(v));
    }
    else if (tab === 'map') v.innerHTML = renderStrandMap(project, result, { editable: true });
    else {
        v.innerHTML = `<div class="issues">${result.problems.length ? result.problems.map(pr => {
            const l = project.channels.find(x => x.id === pr.linkId);
            return `<div class="card ${pr.level === 'warn' ? 'warn' : 'err'}" data-edit-ch="${esc(pr.linkId)}">
                <div class="top"><span class="name">${esc(l ? l.name : 'Channel')}</span></div>
                <div class="msg ${pr.level === 'warn' ? 'warn' : 'err'}">${esc(pr.msg)}</div></div>`;
        }).join('') : '<div class="empty">No issues. Every channel has its strands.</div>'}</div>`;
    }
}

function renderAll() {
    if (!project) return;
    const sel = $('#project-select');
    const opt = sel.querySelector(`option[value="${CSS.escape(project.id)}"]`);
    if (opt) opt.textContent = project.name || 'Untitled';
    const active = document.activeElement;
    const focusKey = active && active.closest('#sidebar') && (active.dataset.proj || active.dataset.locField)
        ? { proj: active.dataset.proj, loc: active.closest('[data-loc]')?.dataset.loc, field: active.dataset.locField, pos: active.selectionStart }
        : null;
    renderSidebar();
    renderView();
    if (focusKey) {
        const el = focusKey.proj ? $(`#sidebar [data-proj="${focusKey.proj}"]`)
            : $(`#sidebar [data-loc="${CSS.escape(focusKey.loc)}"] [data-loc-field="${focusKey.field}"]`);
        if (el) { el.focus(); try { el.setSelectionRange(focusKey.pos, focusKey.pos); } catch { /* */ } }
    }
}

// ---- modal -----------------------------------------------------------------
let modalSave = null;
function openModal(title, html, onSave, wire) {
    $('#modal-back .modal').classList.remove('wide', 'tall'); $('#modal-ok').textContent = 'Save';
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = html;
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
      <label class="f full"><span>Name / ID</span><input type="text" name="name" value="${esc(c.name || '')}" placeholder="e.g. TAC A, TAC 24 Red"></label>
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
      <div class="full"><div class="lbl" style="margin-bottom:4px">Bad strands - click to mark</div><div class="strand-grid" id="bad-grid"></div></div>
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
    openModal(isNew ? 'New fiber cable' : `Edit ${c.name || 'cable'}`, html, root => {
        const strands = parseInt(val(root, 'strands'), 10);
        if (!(strands >= 1)) { toast('Give the cable a strand count.'); return false; }
        const fromLoc = val(root, 'fromLoc'), toLoc = val(root, 'toLoc');
        if (fromLoc && fromLoc === toLoc) { toast('A cable runs between two different locations.'); return false; }
        const labels = val(root, 'labels');
        const out = {
            ...c, id: c.id || uid(), name: val(root, 'name'), kind: val(root, 'kind'), strands,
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
        return opt(x.id, `${x.name || 'Channel'} · on ${c ? c.name || cableTitle(c) : '?'}${c ? ` (${locName(c.fromLoc)} ⇄ ${locName(c.toLoc)})` : ''}`, v || '');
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
    const runIds = new Set([...chain].map(x => x.runId).filter(Boolean));
    project.runs = (project.runs || []).filter(u => !runIds.has(u.id));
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
// The new-channel form: big buttons for a touchscreen, five kinds of line.
// ("More options…" opens the full form.)
const QUICK = [
    { id: 'sdi-tx', label: 'SDI TX', type: 'sdi', strands: 1, flow: 'a2b', sub: end => `${end[0]} → ${end[1]}` },
    { id: 'sdi-rx', label: 'SDI RX', type: 'sdi', strands: 1, flow: 'b2a', sub: end => `${end[1]} → ${end[0]}` },
    { id: 'net', label: 'Network', type: 'sfp-bidi', strands: 1, flow: 'bidi', ab: true, sub: () => 'BiDi A / B · 1 strand' },
    { id: 'audio', label: 'Audio', type: 'audio', strands: 1, flow: 'bidi', ab: true, sub: () => 'A / B · 1 strand' },
    { id: 'camera', label: 'Camera SHED', type: 'camera', strands: 2, flow: 'straight', sub: () => 'A to A, B to B · 2 strands' },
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
        root.querySelector('#qk-next').textContent = legs.map(l => `${locName(l.p)} → ${locName(l.q)}: ${l.c ? l.c.name || cableTitle(l.c) : 'a new TAC 24 is added'}`).join('  ⊂⊃  ')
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
        const prefix = { 'sdi-tx': ['TX', 'RX'], 'sdi-rx': ['RX', 'TX'], net: [`NET ${sideF0}`, `NET ${sideT0}`], audio: [`AUDIO ${sideF0}`, `AUDIO ${sideT0}`], camera: ['SHED', 'SHED'] }[k.id];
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
            l.c = { id: uid(), name: `${locName(l.p)} ⇄ ${locName(l.q)}`, kind: 'tac', strands: 24, mode: 'SM', grade: 'OS2', unit: 'ft', length: '',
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
        + (p.locations.length || p.cables.length ? '' : '<div class="full"><button type="button" class="btn btn-sm" id="si-demo">Fill with a demo show</button></div>');
    openModal('Show info', html, root => {
        for (const [k] of fields) p[k] = val(root, k);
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
        `<button type="button" class="qk-btn loc${l.id === sel ? ' on' : ''}" data-${which}="${esc(l.id)}"><b>${esc(l.name)}</b></button>`).join('');
    const nextName = () => { const n = project.cables.filter(c => c.kind === st.kind).length; return `${kindOf(st.kind).short} ${String.fromCharCode(65 + n % 26)}`; };
    const html = `<div class="full qk">
        <div class="qk-route" id="fq-route"></div>
        <div class="qk-h">Fiber</div><div class="qk-row" id="fq-kind"></div>
        <div class="qk-h">Strands</div><div class="qk-row" id="fq-n"></div>
        <div class="qk-h">Ends</div><div class="qk-row" id="fq-conn"></div>
        <div class="qk-h">Mode</div><div class="qk-row" id="fq-mode"></div>
        <div class="qk-two"><div><div class="qk-h">Name</div><input type="text" name="name" id="fq-name"></div>
          <div><div class="qk-h">Length (ft, optional)</div><input type="number" name="length" min="0" placeholder="500"></div></div>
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
        const nm = root.querySelector('#fq-name'); if (!nm.dataset.typed) nm.value = nextName();
    };
    const wire = root => {
        draw(root);
        root.querySelector('#fq-name').addEventListener('input', e => { e.target.dataset.typed = '1'; });
        root.addEventListener('click', e => {
            const b = e.target.closest('button'); if (!b) return;
            const d = b.dataset;
            if (d.from) st.from = d.from;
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
        project.cables.push({ id: uid(), name: val(root, 'name') || nextName(), kind: st.kind, strands: st.strands, mode: st.mode,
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
        return `<div class="fib-row"><div class="grow"><b>${esc(c.name || cableTitle(c))}</b><br><span>${esc([cableTitle(c), connectorText(c), `${locName(c.fromLoc)} ⇄ ${locName(c.toLoc)}`, `${used}/${c.strands} used`].filter(Boolean).join(' · '))}</span></div>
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
    const cableOpts = project.cables.map(c => opt(c.id, `${c.name || cableTitle(c)} · ${cableTitle(c)} · ${locName(c.fromLoc)} ⇄ ${locName(c.toLoc)}`, ch.cableId)).join('');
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
    ch.cableId = c.id; ch.assigned = want;
    toast(`${ch.name} moved to ${c.name} ${want.map(s => strandName(s, c)).join(', ')}.`);
    changed();
}

// ---- devices, runs and the library ----------------------------------------------
// Locations, then devices placed at a location, then runs between them; the
// fiber between each pair of locations is added for the runs.
let library = [];
let libraryRemoved = [];
async function loadLibrary() {
    try { const l = await api('GET', '/api/library'); library = l.devices || []; libraryRemoved = l.removed || []; } catch { library = []; return; }
    // Devices built before BiDi was read from the signal: put them right once.
    const fixed = library.filter(d => tidyPorts(d));
    if (fixed.length) await saveLibrary();
}
async function saveLibrary() {
    try { await api('PUT', '/api/library', { devices: library, removed: libraryRemoved }); } catch (e) { toast(`Library not saved: ${e.message}`); }
}
const libDevice = id => library.find(d => d.id === id);
const rackOf = id => (project.racks || []).find(r => r.id === id);
const dirShort = p => (PORT_DIRS[p.dir] || {}).short || '';
// What a port has to meet at the far end: an RX for a TX, a BiDi B for an A.
const takesText = p => (p.dir === 'tx' ? 'RX' : p.dir === 'rx' ? 'TX' : p.dir === 'bidi' && sideOf(p) ? `BiDi ${otherSide(sideOf(p))}` : dirShort(p));
const sideTag = s => (s ? ` <span class="side-tag" title="BiDi ${s} end">${s}</span>` : '');
const deviceOptions = (sel, filter = () => true) => CATEGORIES.map(cat => {
    const list = library.filter(d => (d.category || 'Other') === cat && filter(d));
    return list.length ? `<optgroup label="${esc(categoryLabel(cat))}">${list.map(d => opt(d.id, `${d.name}${d.manufacturer && !d.name.startsWith(d.manufacturer) ? ` · ${d.manufacturer}` : ''} · ${d.ports.length} port${d.ports.length === 1 ? '' : 's'}, ${deviceStrands(d)} strands`, sel)).join('')}</optgroup>` : '';
}).join('') + (() => {
    const rest = library.filter(d => !CATEGORIES.includes(d.category || 'Other') && filter(d));
    return rest.length ? `<optgroup label="Other">${rest.map(d => opt(d.id, d.name, sel)).join('')}</optgroup>` : '';
})();

function devicesPanelBody() {
    const racks = project.racks || [];
    if (!racks.length) return '<div class="empty">Place your gear at each location: a camera shed, an AJA FiDO, a BiDi SFP… Build or browse devices in the Device library.</div>';
    const used = usedPorts(project);
    return project.locations.map(l => {
        const here = racks.filter(r => r.locId === l.id);
        if (!here.length) return '';
        return `<div class="group-label">${esc(l.name || 'Unnamed')}</div>` + here.map(r => {
            const on = r.ports.filter(x => used.has(`${r.id}:${x.id}`)).length;
            const colors = r.ports.filter(x => x.color).map(x => `<i class="sw" title="${esc(x.name)}" style="background:${PORT_COLOR_HEX[x.color] || '#777'}"></i>`).join('');
            return `<div class="card rack-card" data-edit-rack="${esc(r.id)}">
              <div class="top"><span class="name">${esc(r.name)}</span>
                <span class="acts"><button class="btn btn-icon" data-dup-rack="${esc(r.id)}" title="Duplicate">⧉</button>
                <button class="btn btn-icon btn-danger" data-del-rack="${esc(r.id)}" title="Remove">✕</button></span></div>
              <div class="sub">${esc(r.model || r.deviceName || '')}${colors ? ' ' + colors : ''}</div>
              <div><span class="chip${on < r.ports.length ? '' : ' ok'}">${on}/${r.ports.length} ports connected</span> <span class="chip">${deviceStrands(r)} strand${deviceStrands(r) === 1 ? '' : 's'}</span></div>
            </div>`;
        }).join('');
    }).join('') + (() => {
        const lost = racks.filter(r => !project.locations.some(l => l.id === r.locId));
        return lost.length ? '<div class="group-label">No location</div>' + lost.map(r => `<div class="card err" data-edit-rack="${esc(r.id)}"><div class="top"><span class="name">${esc(r.name)}</span></div><div class="msg err">Pick its location.</div></div>`).join('') : '';
    })();
}

// Runs, by the pair of locations they join, then by the two devices.
function runsPanelBody() {
    const runs = project.runs || [];
    const head = `<div class="hint run-btns"><button class="btn btn-sm btn-primary" data-connect="1">+ Connect devices</button> <button class="btn btn-sm" data-single="1">+ Single run</button></div>`;
    if (!runs.length) return head + '<div class="empty">Connect a device to its twin at another location (every TX meets an RX), or add a single run for an add-on, either way. The fiber is added for you.</div>';
    const ends = runs.map(r => runEnds(project, r)).filter(Boolean);
    const pairs = new Map();
    ends.forEach(e => {
        const k = [e.locA, e.locB].sort().join('|');
        if (!pairs.has(k)) pairs.set(k, []);
        pairs.get(k).push(e);
    });
    const chOf = id => project.channels.find(ch => ch.runId === id);
    let html = head;
    for (const [, list] of pairs) {
        const cabIds = [...new Set(list.map(e => chOf(e.run.id)?.cableId).filter(Boolean))];
        const cabs = cabIds.map(id => project.cables.find(c => c.id === id)).filter(Boolean);
        html += `<div class="group-label">${esc(locName(list[0].locA))} ⇄ ${esc(locName(list[0].locB))} · ${cabs.map(c => `${c.auto ? '' : esc(c.name) + ' · '}${esc(cableTitle(c))} ${esc(connectorText(c))}${c.auto ? ' · auto' : ''}`).join(', ') || 'no fiber'}</div>`;
        const bundles = new Map();
        list.forEach(e => {
            const k = `${e.rackA.id}>${e.rackB ? e.rackB.id : 'open:' + e.locB + ':' + e.farName}`;
            if (!bundles.has(k)) bundles.set(k, []);
            bundles.get(k).push(e);
        });
        for (const [k, b] of bundles) {
            const e0 = b[0];
            const strands = b.flatMap(e => chOf(e.run.id)?.assigned || []);
            const bad = b.filter(e => !(chOf(e.run.id)?.assigned || []).length).length;
            html += `<details class="card run-card${bad ? ' err' : ''}"${openBundles.has(k) ? ' open' : ''} data-bundle="${esc(k)}"><summary class="top">
                <span class="name">${esc(e0.rackA.name)} → ${esc(e0.farName || locName(e0.locB))}</span>
                <span class="acts"><button class="btn btn-icon btn-danger" data-del-bundle="${esc(b.map(e => e.run.id).join(','))}" title="Remove these runs">✕</button></span></summary>
                <div class="sub">${b.length} run${b.length === 1 ? '' : 's'} · ${strands.length} strand${strands.length === 1 ? '' : 's'}${strands.length ? ` · ${esc(rangeText(strands))}` : ''}</div>
                ${bad ? `<div class="msg err">${bad} run${bad === 1 ? " doesn't" : "s don't"} fit. Add another fiber between these locations.</div>` : ''}
                <table class="run-list">${b.map(e => {
                    const ch = chOf(e.run.id);
                    const c = ch && project.cables.find(x => x.id === ch.cableId);
                    const s = (ch?.assigned || []).map(v => `${swatchHTML(v, c)}${esc(String(v))}`).join(' ');
                    const [sA, sB] = runSides(e.portA, e.portB);
                    const clash = sA && sA === sB;
                    return `<tr${clash ? ' class="clash" title="Both ends are BiDi ' + sA + ': an A end must meet a B end"' : ''}><td>${esc(e.portA.name)}${sideTag(sA)}</td><td class="dim">${esc(dirShort(e.portA))}</td><td>${esc(e.portB ? e.portB.name : farName(e.portA))}${sideTag(sB)}</td><td>${s || '<b>—</b>'}</td>
                        <td><button class="btn btn-icon btn-danger" data-del-run="${esc(e.run.id)}" title="Remove this run">✕</button></td></tr>`;
                }).join('')}</table></details>`;
        }
    }
    const broken = runs.length - ends.length;
    if (broken) html += `<div class="msg err">${broken} run${broken === 1 ? ' has' : 's have'} lost a device or location. <button class="btn btn-sm" data-prune-runs="1">Remove ${broken === 1 ? 'it' : 'them'}</button></div>`;
    return html;
}
const openBundles = new Set();

// Place (or edit) a device from the library at a location.
function placeForm(r) {
    const isNew = !r;
    if (!library.length) return toast('The device library is empty. Add a device to it first.');
    r = r || { deviceId: localGet('ofp.lastDevice', '') || library[0].id, name: '', locId: localGet('ofp.lastLoc', '') };
    if (!project.locations.some(l => l.id === r.locId)) r.locId = project.locations[0]?.id || '';
    const html = `
      ${isNew ? `<label class="f full"><span>Device</span><select name="deviceId">${deviceOptions(r.deviceId)}</select></label>
        <p class="hint full" id="dev-info"></p>`
        : `<p class="hint full">${esc(r.model || r.deviceName)} · ${r.ports.length} ports. Its ports are a copy from the library. <button type="button" class="btn btn-sm" id="btn-refresh-ports">Reload ports from the library</button></p>`}
      <label class="f"><span>Name in this show</span><input type="text" name="name" value="${esc(r.name)}" placeholder="e.g. Camera Shed 1"></label>
      <label class="f"><span>Location</span><select name="locId">${locOptions(r.locId)}</select></label>
      ${isNew ? `<label class="f"><span>How many</span><input type="number" name="count" min="1" max="24" value="1"></label>
        <p class="hint" style="align-self:end">More than one numbers them (Camera Shed 1, Camera Shed 2…).</p>` : ''}`;
    const wire = root => {
        const sel = root.querySelector('[name=deviceId]');
        const info = () => {
            const d = libDevice(sel.value); if (!d) return;
            root.querySelector('#dev-info').textContent = [d.manufacturer, d.model].filter(Boolean).join(' ') + ` · ${d.ports.map(x => x.name).join(', ')}`;
        };
        if (sel) { sel.onchange = info; info(); }
        const b = root.querySelector('#btn-refresh-ports');
        if (b) b.onclick = () => {
            const d = libDevice(r.deviceId);
            if (!d) return toast('That device is no longer in the library.');
            const keep = new Set(r.ports.map(x => x.id));
            r.ports = d.ports.map(x => ({ ...x }));
            const gone = [...keep].filter(id => !r.ports.some(x => x.id === id)).length;
            toast(`Reloaded ${r.ports.length} ports${gone ? `; ${gone} run${gone === 1 ? '' : 's'} lost a port` : ''}.`);
        };
    };
    openModal(isNew ? 'Place a device' : `Edit ${r.name}`, html, root => {
        const locId = val(root, 'locId');
        if (!locId) { toast('Pick where the device is.'); return false; }
        localSet('ofp.lastLoc', locId);
        if (!isNew) { Object.assign(r, { name: val(root, 'name') || r.name, locId }); return changed(); }
        const d = libDevice(val(root, 'deviceId'));
        localSet('ofp.lastDevice', d.id);
        const n = Math.max(1, parseInt(val(root, 'count'), 10) || 1);
        const base = val(root, 'name') || d.name;
        const already = project.racks.filter(x => x.deviceId === d.id).length;
        for (let i = 0; i < n; i++) {
            const name = n > 1 || (already && !val(root, 'name')) ? `${base} ${already + i + 1}` : base;
            project.racks.push(placeDevice(d, { name, locId }));
        }
        changed();
    }, wire);
}

// The far end of a run: a device at another location, or an open end (a
// patch panel, the truck) named at a location.
function farFields(rackA) {
    const others = project.racks.filter(r => r.id !== rackA?.id && r.locId && r.locId !== rackA?.locId);
    return `<label class="f"><span>To</span><select name="toRack">${others.map(r => opt(r.id, `${r.name} · ${locName(r.locId)}`, '')).join('')}${opt('__open', 'An open end (not a device)…', others.length ? '' : '__open')}</select></label>
        <label class="f open-only"><span>Open end at</span><select name="openLoc">${locOptions(project.locations.find(l => l.id !== rackA?.locId)?.id, '— location —')}</select></label>
        <label class="f open-only full"><span>Open end name</span><input type="text" name="openName" placeholder="e.g. Truck patch, Router"></label>`;
}

function connectForm() {
    const racks = project.racks || [];
    if (racks.length < 1) return toast('Place a device first.');
    const html = `
      <label class="f"><span>From</span><select name="fromRack">${racks.map(r => opt(r.id, `${r.name} · ${locName(r.locId)}`, '')).join('')}</select></label>
      <div class="full" id="far"></div>
      <p class="hint full" id="match-hint"></p>
      <div class="full" id="match"></div>`;
    // rows[i] = { a: port, b: port|null, on: bool }; `pick` is the far port chosen per row.
    let rows = [];
    let showAll = false;
    const wire = root => {
        const from = root.querySelector('[name=fromRack]');
        const drawFar = () => {
            root.querySelector('#far').outerHTML = `<div class="full sub-grid" id="far">${farFields(rackOf(from.value))}</div>`;
            const far = root.querySelector('#far');
            far.querySelectorAll('select,input').forEach(x => { x.onchange = x.oninput = remake; });
            remake();
        };
        const target = () => {
            const toSel = root.querySelector('[name=toRack]');
            return toSel.value === '__open' ? null : rackOf(toSel.value);
        };
        const remake = () => {
            const a = rackOf(from.value), b = target();
            rows = firstOfPairs(matchPorts(project, a, b).map(m => ({ ...m, on: !b || !!m.b })));
            draw();
        };
        // The far ports a row can take: free on the far device, and the
        // right way round (a TX meets an RX, BiDi meets BiDi, a pair a pair).
        const freeB = () => {
            const b = target(); if (!b) return [];
            const used = usedPorts(project);
            return b.ports.filter(x => !used.has(`${b.id}:${x.id}`));
        };
        const draw = () => {
            const a = rackOf(from.value), b = target(), open = !b;
            root.querySelectorAll('.open-only').forEach(x => { x.style.display = open ? '' : 'none'; });
            const fb = freeB();
            const canTake = m => fb.some(x => compatible(m.a, x));
            const hidden = open || showAll ? 0 : rows.filter(m => !m.b && !canTake(m)).length;
            root.querySelector('#match-hint').textContent = open
                ? 'Every free port runs to the open end. Untick any you don\'t want.'
                : 'Pick the port each one lands on: any free port that takes it (a TX goes to an RX, a BiDi A end to a B end). Matching numbers are filled in for you.';
            if (!rows.length) { root.querySelector('#match').innerHTML = '<div class="empty">Every port on this device is already connected.</div>'; return; }
            const takenBy = new Map(rows.filter(m => m.on && m.b).map(m => [m.b.id, m]));
            const body = rows.map((m, i) => {
                if (!open && !showAll && !m.b && !canTake(m)) return '';
                const choices = fb.filter(x => compatible(m.a, x));
                const sel = open ? esc(portLabel({ name: farName(m.a) }, runSides(m.a, null)[1]))
                    : `<select data-farport="${i}">${opt('', choices.length ? '— not connected —' : `— no free ${takesText(m.a)} on ${b.name} —`, m.b ? m.b.id : '')}${choices.map(x => {
                        const other = takenBy.get(x.id);
                        return opt(x.id, `${portLabel(x)}${other && other !== m ? ` (now on ${other.a.name})` : ''}`, m.b && m.on ? m.b.id : '');
                    }).join('')}</select>`;
                return `<tr><td><input type="checkbox" data-row="${i}"${m.on ? ' checked' : ''}${!open && !m.b ? ' disabled' : ''}></td><td>${esc(portLabel(m.a))}</td><td>${esc(dirShort(m.a))}</td><td>${sel}</td><td>${portStrands(m.a)}</td></tr>`;
            }).join('');
            const n = rows.filter(m => m.on && (open || m.b)).length;
            root.querySelector('#match').innerHTML = `<table class="ports-table preview"><thead><tr><th></th><th>${esc(a.name)}</th><th>Way</th><th>${open ? 'Open end' : esc(b.name)}</th><th>Strands</th></tr></thead><tbody>${body}</tbody></table>
                <div class="hint" style="margin-top:6px">${n} run${n === 1 ? '' : 's'} will be added.
                ${hidden ? ` ${hidden} port${hidden === 1 ? ' has' : 's have'} nothing free to land on at ${esc(b.name)}: connect ${hidden === 1 ? 'it' : 'them'} to another device. <button type="button" class="btn btn-sm" data-show-all="1">Show them</button>` : ''}
                ${!open ? ' <button type="button" class="btn btn-sm" data-clear-all="1">Clear all</button> <button type="button" class="btn btn-sm" data-fill-order="1">Fill in order</button>' : ''}</div>`;
            root.querySelectorAll('[data-farport]').forEach(selEl => {
                selEl.onchange = () => {
                    const m = rows[+selEl.dataset.farport];
                    const port = fb.find(x => x.id === selEl.value) || null;
                    if (port) rows.forEach(o => { if (o !== m && o.b && o.b.id === port.id) { o.b = null; o.on = false; } });
                    m.b = port; m.on = !!port;
                    draw();
                };
            });
            root.querySelectorAll('[data-row]').forEach(cb => { cb.onchange = () => { rows[+cb.dataset.row].on = cb.checked; draw(); }; });
            const sa = root.querySelector('[data-show-all]'); if (sa) sa.onclick = () => { showAll = true; draw(); };
            const ca = root.querySelector('[data-clear-all]'); if (ca) ca.onclick = () => { rows.forEach(m => { m.b = null; m.on = false; }); draw(); };
            const fo = root.querySelector('[data-fill-order]');
            if (fo) fo.onclick = () => {
                // Every free port of the far device, in panel order, to the
                // next port here that takes it, ignoring the numbers.
                const left = [...fb];
                rows.forEach(m => {
                    const i = left.findIndex(x => compatible(m.a, x));
                    m.b = i >= 0 ? left.splice(i, 1)[0] : null;
                    m.on = !!m.b;
                });
                draw();
            };
        };
        from.onchange = () => { showAll = false; drawFar(); };
        drawFar();
    };
    openModal('Connect devices', html, root => {
        const a = rackOf(val(root, 'fromRack'));
        const to = val(root, 'toRack');
        const open = to === '__open';
        const openLoc = open ? val(root, 'openLoc') : '';
        if (open && (!openLoc || openLoc === a.locId)) { toast('Pick the location of the open end: not where the device is.'); return false; }
        const pick = rows.filter(m => m.on && (open || m.b));
        if (!pick.length) { toast('Nothing to connect: pick a far port on at least one row.'); return false; }
        const name = open ? val(root, 'openName') || locName(openLoc) : '';
        pick.forEach(m => project.runs.push(makeRun(a, m.a, open ? { locId: openLoc, name } : { rack: rackOf(to), port: m.b })));
        toast(`${pick.length} run${pick.length === 1 ? '' : 's'} added.`);
        changed();
    }, wire);
    $('#modal-back .modal').classList.add('wide');
    $('#modal-ok').textContent = 'Connect';
}

// One run: one port of a device to one port at the far end, either way.
function singleRunForm() {
    const racks = project.racks || [];
    if (!racks.length) return toast('Place a device first.');
    const used = usedPorts(project);
    const freePorts = r => r.ports.filter(x => !used.has(`${r.id}:${x.id}`));
    const withFree = racks.filter(r => freePorts(r).length);
    if (!withFree.length) return toast('Every port is already on a run.');
    const html = `
      <label class="f"><span>From device</span><select name="fromRack">${withFree.map(r => opt(r.id, `${r.name} · ${locName(r.locId)}`, '')).join('')}</select></label>
      <label class="f"><span>Port</span><select name="fromPort"></select></label>
      <div class="full sub-grid" id="far"></div>
      <label class="f to-port"><span>To port</span><select name="toPort"></select></label>
      <label class="f full"><span>Run name (optional)</span><input type="text" name="runName" placeholder="e.g. Program return, Cam 4 add-on"></label>
      <label class="f"><span>⊂⊃ Barrel at this end</span><select name="barA">${opt('', 'No barrel', '')}${CONNECTORS.map(x => opt(x, `Add a barrel here, out ${x}`, '')).join('')}</select></label>
      <label class="f"><span>⊂⊃ Barrel at the far end</span><select name="barB">${opt('', 'No barrel', '')}${CONNECTORS.map(x => opt(x, `Add a barrel here, out ${x}`, '')).join('')}</select></label>
      <label class="f full"><span>⊂⊃ At the far end, barrel through to</span><select name="joinB">${opt('', 'Nothing: the run ends there', '')}${project.channels.filter(x => result.assignments[x.id]).map(x => opt(x.id, `${x.name || 'Channel'} · ${(project.cables.find(k => k.id === x.cableId) || {}).name || ''}`, '')).join('')}</select></label>
      <p class="hint full" id="run-hint"></p>`;
    const wire = root => {
        const from = root.querySelector('[name=fromRack]'), fp = root.querySelector('[name=fromPort]');
        const fillPorts = () => {
            fp.innerHTML = freePorts(rackOf(from.value)).map(x => opt(x.id, `${portLabel(x)} · ${dirShort(x)} · ${x.connector}`, '')).join('');
            root.querySelector('#far').innerHTML = farFields(rackOf(from.value));
            root.querySelectorAll('#far select, #far input').forEach(x => { x.onchange = x.oninput = fillTo; });
            pickFar();
            fillTo();
        };
        const fillTo = () => {
            const a = rackOf(from.value), pa = a.ports.find(x => x.id === fp.value);
            const toSel = root.querySelector('[name=toRack]'), open = toSel.value === '__open';
            root.querySelectorAll('.open-only').forEach(x => { x.style.display = open ? '' : 'none'; });
            root.querySelector('.to-port').style.display = open ? 'none' : '';
            const b = open ? null : rackOf(toSel.value);
            const tp = root.querySelector('[name=toPort]');
            const ok = b ? freePorts(b).filter(x => pa && compatible(pa, x)) : [];
            tp.innerHTML = opt('', ok.length ? 'Pick a port…' : 'No free port', '') + ok.map(x => opt(x.id, `${portLabel(x)} · ${dirShort(x)} · ${x.connector}`, '')).join('');
            const hint = root.querySelector('#run-hint');
            if (!pa) hint.textContent = '';
            else if (b && !ok.length) hint.textContent = `${b.name} has no free ${takesText(pa)} port for it.`;
            else hint.textContent = pa.dir === 'tx' ? `Sends from ${a.name} (${locName(a.locId)}) to the far end.`
                : pa.dir === 'rx' ? `Comes into ${a.name} (${locName(a.locId)}) from the far end.`
                : pa.dir === 'bidi' ? `BiDi on one strand. ${a.name} is the ${runSides(pa, null)[0]} end, so the far end is a BiDi ${runSides(pa, null)[1]}.`
                : `${PORT_DIRS[pa.dir].label}.`;
        };
        // The far device that has a free port taking this signal, if any.
        const pickFar = () => {
            const a = rackOf(from.value), pa = a.ports.find(x => x.id === fp.value);
            const toSel = root.querySelector('[name=toRack]');
            const fits = [...toSel.options].map(o => o.value).filter(v => v !== '__open').find(v => pa && freePorts(rackOf(v)).some(x => compatible(pa, x)));
            toSel.value = fits || '__open';
        };
        from.onchange = fillPorts; fp.onchange = () => { pickFar(); fillTo(); };
        fillPorts();
    };
    openModal('Single run', html, root => {
        const a = rackOf(val(root, 'fromRack')), pa = a.ports.find(x => x.id === val(root, 'fromPort'));
        if (!pa) { toast('Pick the port.'); return false; }
        const to = val(root, 'toRack');
        let run;
        if (to === '__open') {
            const loc = val(root, 'openLoc');
            if (!loc || loc === a.locId) { toast('Pick the location of the far end: not where the device is.'); return false; }
            run = makeRun(a, pa, { locId: loc, name: val(root, 'openName') || locName(loc) });
        } else {
            const b = rackOf(to), pb = b && b.ports.find(x => x.id === val(root, 'toPort'));
            if (!pb) { toast('Pick a port at the far end that takes this signal.'); return false; }
            run = makeRun(a, pa, { rack: b, port: pb });
        }
        if (val(root, 'runName')) run.name = val(root, 'runName');
        project.runs.push(run);
        changed();
        // Barrels go on the run's channel, now that it has its fiber.
        const barA = val(root, 'barA'), barB = val(root, 'barB'), joinB = val(root, 'joinB');
        const ch = project.channels.find(x => x.runId === run.id);
        if (ch && (barA || barB || joinB)) {
            const le = ['a', 'b'].find(e => endLocation(project, result, ch, e) === a.locId) || 'a', fe = le === 'a' ? 'b' : 'a';
            if (barA) ch[le + 'Barrel'] = barA;
            if (barB) ch[fe + 'Barrel'] = barB;
            if (joinB) setJoin(ch, fe, joinB);
            changed();
        }
    }, wire);
}

// ---- the library: browse on the left, edit on the right ----------------------
function libraryForm(selectId) {
    let current = selectId ? structuredClone(libDevice(selectId)) : null;
    let dirty = false;
    let query = '', cat = '';
    const html = `<div class="full lib-wrap">
        <div class="lib-left">
          <input type="search" id="lib-q" placeholder="Search devices">
          <select id="lib-cat">${opt('', 'All categories', '')}${CATEGORIES.map(c => opt(c, categoryLabel(c), '')).join('')}</select>
          <div class="lib-new"><button type="button" class="btn btn-sm" data-lib-new="rack">+ New fiber group</button><button type="button" class="btn btn-sm" data-lib-new="single">+ New single</button></div>
          <div id="lib-list" class="lib-list"></div>
        </div>
        <div class="lib-right" id="lib-edit"></div></div>`;
    const wire = body => {
        const root = body.querySelector('.lib-wrap');
        const list = root.querySelector('#lib-list'), ed = root.querySelector('#lib-edit');
        const drawList = () => {
            const q = query.toLowerCase();
            const shown = library.filter(d => (!cat || (d.category || 'Other') === cat)
                && (!q || [d.name, d.manufacturer, d.model, d.notes].join(' ').toLowerCase().includes(q)));
            const makers = [...new Set(shown.map(d => d.manufacturer || 'Custom'))].sort((x, y) => x.localeCompare(y));
            list.innerHTML = makers.map(m => `<div class="group-label">${esc(m)}</div>` + shown.filter(d => (d.manufacturer || 'Custom') === m).map(d =>
                `<div class="lib-item${current && current.id === d.id ? ' on' : ''}" data-lib-pick="${esc(d.id)}"><b>${esc(d.name)}</b>
                  <span>${esc(d.kind === 'rack' ? 'Fiber group' : 'Single')} · ${d.ports.length}p · ${deviceStrands(d)}s</span></div>`).join('')).join('')
                || '<div class="empty">Nothing matches.</div>';
        };
        const drawEdit = () => {
            if (!current) { ed.innerHTML = '<div class="empty">Pick a device to see or change it, or make a new one.</div>'; return; }
            const d = current;
            const connOpts = (sel, blank) => (blank ? opt('', blank, sel) : '') + CONNECTORS.map(x => opt(x, x, sel)).join('');
            // A BiDi port is an A or a B end; left blank, its name says ("Network A").
            const sideCell = x => {
                if (x.dir !== 'bidi') return '<span class="dim">—</span>';
                const fromName = sideOf({ ...x, side: '' });
                return `<select data-k="side" title="BiDi optics come in pairs: an A end meets a B end">${opt('', fromName ? `${fromName} (name)` : '—', x.side || '')}${opt('A', 'A', x.side)}${opt('B', 'B', x.side)}</select>`;
            };
            const row = (x, i) => `<tr data-i="${i}">
                <td><input type="text" data-k="name" value="${esc(x.name)}"></td>
                <td><select data-k="type">${CHANNEL_TYPES.map(t => opt(t.id, t.short, x.type)).join('')}</select></td>
                <td><select data-k="dir">${Object.entries(PORT_DIRS).map(([k, v]) => opt(k, v.short, x.dir)).join('')}</select></td>
                <td class="num">${portStrands(x)}</td>
                <td><select data-k="connector">${connOpts(x.connector)}</select></td>
                <td><select data-k="equip">${connOpts(x.equip, 'Same')}</select></td>
                <td>${sideCell(x)}</td>
                <td><select data-k="color">${Object.entries(PORT_COLORS).map(([k, v]) => opt(k, v, x.color)).join('')}</select></td>
                <td><input type="text" data-k="note" value="${esc(x.note || '')}" placeholder="e.g. 12G-SDI"></td>
                <td class="acts"><button type="button" class="btn btn-icon" data-up="${i}" title="Move up">↑</button><button type="button" class="btn btn-icon" data-copy="${i}" title="Duplicate (number steps up)">⧉</button><button type="button" class="btn btn-icon btn-danger" data-rm="${i}" title="Remove">✕</button></td></tr>`;
            ed.innerHTML = `
              <div class="lib-fields">
                <label class="f"><span>Name</span><input type="text" data-d="name" value="${esc(d.name)}" placeholder="e.g. Camera Shed"></label>
                <label class="f"><span>Manufacturer</span><input type="text" data-d="manufacturer" value="${esc(d.manufacturer || '')}" placeholder="e.g. AJA"></label>
                <label class="f"><span>Model</span><input type="text" data-d="model" value="${esc(d.model || '')}" placeholder="e.g. FiDO-4T-ST"></label>
                <label class="f"><span>Category</span><select data-d="category">${CATEGORIES.map(c => opt(c, categoryLabel(c), d.category || 'Other')).join('')}</select></label>
                <label class="f"><span>Kind</span><select data-d="kind">${opt('rack', 'Fiber group (many ports)', d.kind)}${opt('single', 'Single channel', d.kind)}</select></label>
                <label class="f"><span>Fiber</span><select data-d="mode">${opt('SM', 'Single mode', d.mode || 'SM')}${opt('MM', 'Multimode', d.mode)}</select></label>
                <label class="f wide2"><span>Notes</span><input type="text" data-d="notes" value="${esc(d.notes || '')}"></label>
              </div>
              <div class="lbl" style="margin:8px 0 4px">Ports in panel order · ${d.ports.length} ports, ${deviceStrands(d)} strands. TX sends out of this device, RX comes into it. Connector is what the fiber plugs into; Gear is what the equipment uses behind it (a BiDi SFP is LC behind an ST panel). A/B: BiDi optics and converters come in pairs, and an A end meets a B end.</div>
              <table class="ports-table"><thead><tr><th>Port</th><th>Signal</th><th>Way</th><th>Strands</th><th>Connector</th><th>Gear</th><th title="BiDi end: an A end meets a B end">A/B</th><th>Colour</th><th>Note</th><th></th></tr></thead><tbody id="ports-body">${d.ports.map(row).join('')}</tbody></table>
              <div class="port-tools">
                <button type="button" class="btn btn-sm" id="port-add">+ Port</button>
                <span class="hint">Add</span><input type="number" id="qa-n" min="1" max="96" value="4" style="width:52px">
                <input type="text" id="qa-name" value="SDI TX" style="width:90px" title="Ports are numbered after this name">
                <select id="qa-type">${CHANNEL_TYPES.map(t => opt(t.id, t.short, 'sdi')).join('')}</select>
                <select id="qa-dir">${Object.entries(PORT_DIRS).map(([k, v]) => opt(k, v.short, 'tx')).join('')}</select>
                <select id="qa-conn">${connOpts('ST')}</select>
                <button type="button" class="btn btn-sm" id="qa-go">Add ports</button>
                <span class="hint">or the ports of</span><select id="port-from">${library.filter(x => x.id !== d.id).map(x => opt(x.id, x.name, '')).join('')}</select>
                <button type="button" class="btn btn-sm" id="port-from-add">Add</button>
              </div>
              <div class="lib-actions">${dirty ? '<span class="msg warn">Not saved yet</span>' : ''}<span class="grow"></span>
                ${library.some(x => x.id === d.id) ? `<button type="button" class="btn btn-sm" data-lib-dup="1">Duplicate</button><button type="button" class="btn btn-sm btn-danger" data-lib-del="1">Remove from library</button>` : ''}
                <button type="button" class="btn btn-sm btn-primary" data-lib-save="1">Save device</button></div>`;
        };
        const touch = () => { if (!dirty) { dirty = true; drawEdit(); } };
        const leave = () => !dirty || confirm('Discard the changes to this device?');
        root.querySelector('#lib-q').oninput = e => { query = e.target.value; drawList(); };
        root.querySelector('#lib-cat').onchange = e => { cat = e.target.value; drawList(); };
        root.addEventListener('input', e => {
            const t = e.target;
            if (!current) return;
            if (t.dataset.d) { current[t.dataset.d] = t.value; dirty = true; return; }
            const tr = t.closest('#ports-body tr[data-i]');
            if (tr && t.dataset.k) { current.ports[+tr.dataset.i][t.dataset.k] = t.value; dirty = true; }
        });
        root.addEventListener('change', e => {
            const t = e.target;
            if (!current) return;
            if (t.id === 'qa-type') {
                // the way follows the signal: a BiDi SFP or audio is BiDi, a pair is a pair
                const ty = channelTypeOf(t.value), qd = ed.querySelector('#qa-dir');
                if (ty.flow === 'bidi' && ty.strands === 1) qd.value = 'bidi';
                else if (ty.strands >= 2) qd.value = 'duplex';
                else if (qd.value === 'bidi' || qd.value === 'duplex') qd.value = 'tx';
                return;
            }
            if (t.dataset.d) touch();
            const tr = t.closest('#ports-body tr[data-i]');
            if (tr && t.dataset.k) {
                const x = current.ports[+tr.dataset.i];
                x[t.dataset.k] = t.value;
                if (t.dataset.k === 'type') {
                    const ty = channelTypeOf(x.type);
                    x.dir = ty.flow === 'bidi' ? 'bidi' : ty.strands >= 2 ? 'duplex' : x.dir === 'rx' ? 'rx' : 'tx';
                    if (x.dir === 'duplex' && x.connector === 'LC') x.connector = 'LC duplex';
                }
                // Renamed "Network B 2": it is the B end now.
                if (t.dataset.k === 'name' && nameSide(x.name)) x.side = nameSide(x.name);
                const way = x.dir;
                tidyPort(x);
                if (t.dataset.k === 'dir' && x.dir !== way) toast(`${channelTypeOf(x.type).short} runs BiDi on one strand, so it stays BiDi.`);
                dirty = true; drawEdit();
            }
        });
        root.addEventListener('click', async e => {
            const b = e.target.closest('button, [data-lib-pick]');
            if (!b) return;
            const d = b.dataset;
            const bump = v => (/\d+$/.test(v || '') ? v.replace(/\d+$/, m => String(+m + 1)) : `${v} 2`);
            if (d.libPick) { if (!leave()) return; current = structuredClone(libDevice(d.libPick)); dirty = false; drawList(); return drawEdit(); }
            if (d.libNew) {
                if (!leave()) return;
                current = { id: uid(), name: '', manufacturer: '', model: '', category: d.libNew === 'rack' ? 'Rack' : 'Video', kind: d.libNew, mode: 'SM', notes: '',
                    ports: [{ id: uid(), name: d.libNew === 'rack' ? 'SDI TX 1' : 'SDI TX', type: 'sdi', dir: 'tx', strands: 1, connector: 'ST', equip: '', color: '', note: '' }] };
                dirty = true; drawList(); drawEdit();
                ed.querySelector('[data-d=name]').focus();
                return;
            }
            if (!current) return;
            const ports = current.ports;
            if (d.rm != null) { ports.splice(+d.rm, 1); dirty = true; return drawEdit(); }
            if (d.up != null && +d.up > 0) { const i = +d.up; [ports[i - 1], ports[i]] = [ports[i], ports[i - 1]]; dirty = true; return drawEdit(); }
            if (d.copy != null) { const i = +d.copy; ports.splice(i + 1, 0, { ...ports[i], id: uid(), name: bump(ports[i].name) }); dirty = true; return drawEdit(); }
            if (b.id === 'port-add') {
                const last = ports[ports.length - 1];
                ports.push(last ? { ...last, id: uid(), name: bump(last.name) } : { id: uid(), name: 'Port 1', type: 'sdi', dir: 'tx', strands: 1, connector: 'ST', equip: '', side: '', color: '', note: '' });
                dirty = true; return drawEdit();
            }
            if (b.id === 'qa-go') {
                const n = Math.max(1, parseInt(ed.querySelector('#qa-n').value, 10) || 1);
                const name = ed.querySelector('#qa-name').value.trim() || 'Port';
                const dir = ed.querySelector('#qa-dir').value;
                const start = ports.filter(x => x.name.replace(/\s*\d+$/, '') === name).length;
                for (let i = 1; i <= n; i++) {
                    const x = { id: uid(), name: `${name} ${start + i}`, type: ed.querySelector('#qa-type').value, dir,
                        strands: PORT_DIRS[dir].strands, connector: ed.querySelector('#qa-conn').value, equip: '', side: '', color: '', note: '' };
                    tidyPort(x);
                    ports.push(x);
                }
                dirty = true; return drawEdit();
            }
            if (b.id === 'port-from-add') {
                const src = libDevice(ed.querySelector('#port-from').value); if (!src) return;
                const same = ports.filter(x => x.note === src.name).length / Math.max(1, src.ports.length);
                src.ports.forEach(x => ports.push({ ...x, id: uid(), name: src.ports.length === 1 ? `${x.name} ${same + 1}` : x.name, note: x.note || src.name }));
                dirty = true; return drawEdit();
            }
            if (d.libSave) {
                current.name = current.name.trim();
                if (!current.name) return toast('Give the device a name.');
                current.ports = current.ports.filter(x => x.name.trim());
                if (!current.ports.length) return toast('A device needs at least one port.');
                tidyPorts(current);
                current.edited = true;
                const i = library.findIndex(x => x.id === current.id);
                if (i >= 0) library[i] = structuredClone(current); else library.push(structuredClone(current));
                dirty = false; await saveLibrary(); drawList(); drawEdit();
                return toast(`${current.name} saved to the library.`);
            }
            if (d.libDup) {
                if (!leave()) return;
                const src = libDevice(current.id);
                current = { ...structuredClone(src), id: uid(), name: `${src.name} copy`, builtin: false, edited: true, ports: src.ports.map(x => ({ ...x, id: uid() })) };
                dirty = true; drawList(); return drawEdit();
            }
            if (d.libDel) {
                if (!confirm(`Remove ${current.name} from the library? Devices already placed in shows keep their ports.`)) return;
                if (current.builtin) libraryRemoved = [...new Set([...libraryRemoved, current.id])];
                library = library.filter(x => x.id !== current.id);
                current = null; dirty = false;
                await saveLibrary(); drawList(); return drawEdit();
            }
        });
        drawList(); drawEdit();
    };
    openModal('Device library', html, () => {
        if (dirty && !confirm('Close without saving the changes to this device?')) return false;
    }, wire);
    $('#modal-back .modal').classList.add('wide', 'tall');
    $('#modal-ok').textContent = 'Done';
}

// ---- events -----------------------------------------------------------------
$('#sidebar').addEventListener('click', e => {
    const t = e.target;
    const hdr = t.closest('.panel-header');
    if (hdr && !t.closest('button')) {
        const key = hdr.parentElement.dataset.panel;
        folded.has(key) ? folded.delete(key) : folded.add(key);
        localSet('ofp.folded', JSON.stringify([...folded]));
        hdr.parentElement.classList.toggle('folded');
        return;
    }
    const b = t.closest('button');
    if (b) {
        const d = b.dataset;
        if (b.id === 'btn-demo') return fillDemo();
        if (d.repack != null) {
            if (!confirm('Re-pack every fiber from strand 1, in channel order? Channels already patched may move.')) return;
            project.channels.forEach(ch => { ch.assigned = []; });
            toast('Re-packed every fiber.');
            return changed();
        }
        if (d.add === 'locations') {
            project.locations.push({ id: uid(), name: `Location ${project.locations.length + 1}`, where: '' });
            changed();
            setTimeout(() => { const ins = $$('#sidebar [data-loc-field="name"]'); const el = ins[ins.length - 1]; if (el) { el.focus(); el.select(); } });
            return;
        }
        if (d.add === 'cables') return project.locations.length < 2 ? toast('Add at least two locations first.') : cableForm();
        if (d.add === 'racks') return project.locations.length ? placeForm() : toast('Add a location first.');
        if (d.connect) return project.locations.length > 1 ? connectForm() : toast('Add a second location first.');
        if (d.single) return project.locations.length > 1 ? singleRunForm() : toast('Add a second location first.');
        if (d.delRack) {
            const r = project.racks.find(x => x.id === d.delRack);
            const runs = project.runs.filter(u => u.a.rackId === r.id || u.b.rackId === r.id);
            if (!confirm(runs.length ? `Remove ${r.name} and its ${runs.length} run${runs.length > 1 ? 's' : ''}?` : `Remove ${r.name}?`)) return;
            project.racks = project.racks.filter(x => x.id !== r.id);
            project.runs = project.runs.filter(u => !runs.includes(u));
            return changed();
        }
        if (d.dupRack) {
            const r = project.racks.find(x => x.id === d.dupRack);
            const bump = v => (/\d+$/.test(v || '') ? v.replace(/\d+$/, m => String(+m + 1)) : `${v} 2`);
            const copy = { ...structuredClone(r), id: uid(), name: bump(r.name) };
            project.racks.splice(project.racks.indexOf(r) + 1, 0, copy);
            return changed();
        }
        if (d.delRun) { const ch = project.channels.find(x => x.runId === d.delRun); if (ch) removeChain(ch); else project.runs = project.runs.filter(u => u.id !== d.delRun); return changed(); }
        if (d.delBundle) {
            const ids = new Set(d.delBundle.split(','));
            if (ids.size > 1 && !confirm(`Remove these ${ids.size} runs?`)) return;
            project.runs = project.runs.filter(u => !ids.has(u.id));
            return changed();
        }
        if (d.pruneRuns) { project.runs = project.runs.filter(u => runEnds(project, u)); return changed(); }
        if (d.add === 'channels') return project.cables.length ? channelForm() : toast('Add a fiber cable first.');
        if (d.delLoc) {
            const used = project.cables.some(c => c.fromLoc === d.delLoc || c.toLoc === d.delLoc);
            if (used && !confirm('Cables run to this location. Remove it anyway? They will need a new location.')) return;
            project.locations = project.locations.filter(x => x.id !== d.delLoc);
            project.cables.forEach(c => { if (c.fromLoc === d.delLoc) c.fromLoc = ''; if (c.toLoc === d.delLoc) c.toLoc = ''; });
            return changed();
        }
        if (d.delCable && project.cables.find(x => x.id === d.delCable)?.auto && project.channels.some(ch => ch.runId && ch.cableId === d.delCable)) {
            return toast('This fiber is added for the runs between these locations. Remove the runs, or add your own fiber between them and it takes over.');
        }
        if (d.delCable) {
            const on = project.channels.filter(x => x.cableId === d.delCable).length;
            if (!confirm(on ? `Remove this cable? Its ${on} channel${on > 1 ? 's' : ''} will be left without a fiber.` : 'Remove this cable?')) return;
            project.cables = project.cables.filter(x => x.id !== d.delCable);
            project.channels.forEach(x => { if (x.cableId === d.delCable) { x.cableId = ''; x.assigned = []; } });
            return changed();
        }
        if (d.dupCable) {
            const c = project.cables.find(x => x.id === d.dupCable);
            project.cables.push({ ...structuredClone(c), id: uid(), name: `${c.name} copy`, bad: [] });
            return changed();
        }
        if (d.delCh) { const ch = project.channels.find(x => x.id === d.delCh); if (ch) removeChain(ch); return changed(); }
        if (d.dupCh) {
            const x = project.channels.find(v => v.id === d.dupCh);
            const bump = v => (/\d+$/.test(v || '') ? v.replace(/\d+$/, m => String(+m + 1)) : v);
            const copy = { ...x, id: uid(), assigned: [], name: /\d+$/.test(x.name) ? bump(x.name) : `${x.name} 2`, aPort: bump(x.aPort), bPort: bump(x.bPort) };
            delete copy.aJoin; delete copy.bJoin;
            project.channels.splice(project.channels.indexOf(x) + 1, 0, copy);
            return changed();
        }
        return;
    }
    const card = t.closest('[data-edit-cable],[data-edit-ch],[data-edit-rack]');
    if (card) {
        if (card.dataset.editRack) return placeForm(project.racks.find(x => x.id === card.dataset.editRack));
        if (card.dataset.editCable) cableForm(project.cables.find(x => x.id === card.dataset.editCable));
        if (card.dataset.editCh) channelForm(project.channels.find(x => x.id === card.dataset.editCh));
    }
});

$('#sidebar').addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.proj) { project[t.dataset.proj] = t.value; return changed(); }
    if (t.dataset.locField) {
        const l = project.locations.find(x => x.id === t.closest('[data-loc]').dataset.loc);
        l[t.dataset.locField] = t.value;
        changed();
    }
});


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
    document.body.appendChild(pop);
    const r = pop.getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(x + 12, innerWidth - r.width - 8))}px`;
    pop.style.top = `${Math.max(8, Math.min(y - 20, innerHeight - r.height - 8))}px`;
    if (wire) wire(pop);
}
document.addEventListener('mousedown', e => { if (pop && !pop.contains(e.target) && !e.target.closest('#modal-back')) closePop(); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && pop) closePop(); });

// The two places a channel runs between, from its run or its fiber.
function channelPlaces(ch) {
    if (ch.runId) {
        const run = project.runs.find(u => u.id === ch.runId);
        const e = run && runEnds(project, run);
        if (e) return [e.locA, e.locB];
    }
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
    const run = ch.runId && project.runs.find(u => u.id === ch.runId);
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
        <div class="pop-row">${run ? `<input type="text" data-pop="name" value="${esc(run.name || '')}" placeholder="Run name (optional)">` : ''}
          <span class="grow"></span>
          ${run ? '' : '<button type="button" class="btn btn-sm" data-pop="edit">Edit channel…</button>'}
          <button type="button" class="btn btn-sm btn-danger" data-pop="remove">${run ? 'Remove run' : 'Remove'}</button></div>`;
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
        const nameIn = root.querySelector('[data-pop=name]');
        if (nameIn) nameIn.onchange = () => { run.name = nameIn.value.trim(); changed(); again(c && c.id); };
        const ed = root.querySelector('[data-pop=edit]');
        if (ed) ed.onclick = () => { closePop(); channelForm(ch); };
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
    const html = `<div class="pop-h"><b>${esc(c.name)}</b><span>${esc(cableTitle(c))} ${esc(connectorText(c))}${c.auto ? ' · auto' : ''}</span></div>
        <div class="pop-sub">${esc(locName(c.fromLoc))} ⇄ ${esc(locName(c.toLoc))} · ${used}/${c.strands} strands used · ${(c.bad || []).length} bad</div>
        <div class="pop-menu">
          <button type="button" class="btn btn-sm" data-pop="edit">Edit fiber: type, length, connectors, bad strands…</button>
          <button type="button" class="btn btn-sm" data-pop="renumber">Renumber from strand 1 (TX first, device by device)</button>
          <button type="button" class="btn btn-sm" data-pop="add">Add another fiber between ${esc(locName(c.fromLoc))} and ${esc(locName(c.toLoc))}</button>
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
    });
}

// A device box: the device placed in the show, or the channel's own ends.
function deviceBoxClick(chId, end) {
    const ch = project.channels.find(v => v.id === chId);
    if (!ch) return;
    const c = project.cables.find(v => v.id === ch.cableId);
    const loc = c ? (end === 'a' ? c.fromLoc : c.toLoc) : '';
    const name = end === 'a' ? ch.aName : ch.bName;
    const r = project.racks.find(v => v.locId === loc && v.name === name);
    if (r) return placeForm(r);
    if (!ch.runId) return channelForm(ch);
    toast(`${name || 'This end'} is an open end of a run, not a device. Place a device there and connect it to name its ports.`);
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
$('#view').addEventListener('keydown', e => { if (e.target.matches && e.target.matches('input[data-sig]') && e.key === 'Enter') e.target.blur(); });
$('#view').addEventListener('click', e => {
    if (e.target.closest && e.target.closest('input[data-sig]')) return;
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
const dropTarget = e => {
    if (!dragId) return null;
    const el = e.target.closest && e.target.closest('[data-ch], tr[data-cable]');
    if (!el || el.dataset.ch === dragId) return null;
    if (!el.dataset.ch && el.classList.contains('bad')) return null;
    return el;
};
$('#view').addEventListener('dragover', e => {
    const el = dropTarget(e);
    $$('#view .drop').forEach(x => { if (!el || (x.dataset.ch ? x.dataset.ch !== el.dataset.ch : x !== el)) x.classList.remove('drop'); });
    if (!el) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    (el.dataset.ch ? $$(`#view [data-ch="${CSS.escape(el.dataset.ch)}"]`) : [el]).forEach(x => x.classList.add('drop'));
});
$('#view').addEventListener('drop', e => {
    const el = dropTarget(e);
    if (!el) return;
    e.preventDefault();
    const id = dragId;
    dragId = null;
    if (el.dataset.ch) swapChannels(id, el.dataset.ch);
    else moveChannel(id, el.dataset.cable, +el.dataset.strand);
});

$('#tabs').addEventListener('click', e => {
    const t = e.target.closest('.tab');
    if (!t) return;
    tab = t.dataset.tab; localSet('ofp.tab', tab);
    renderView();
});
$('#btn-print').onclick = () => window.print();
// Printing draws every sheet, the strand maps in their printed form.
window.addEventListener('beforeprint', () => {
    if (!project) return;
    $('#view').innerHTML = renderDiagram(project, result) + renderStrandMap(project, result);
    drawFans($('#view'));
});
let fanTimer = null;
window.addEventListener('resize', () => { clearTimeout(fanTimer); fanTimer = setTimeout(() => drawFans($('#view')), 60); });
window.addEventListener('afterprint', () => renderView());
document.addEventListener('toggle', e => {
    const k = e.target.dataset?.bundle;
    if (k) { e.target.open ? openBundles.add(k) : openBundles.delete(k); return; } if (e.target.classList?.contains('tbfields')) localSet('ofp.tbopen', e.target.open ? '1' : ''); }, true);

$('#btn-library').onclick = () => libraryForm();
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
                applyPatch(ch, body);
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
    [['1'], 'Diagram'], [['2'], 'Strand map'], [['3'], 'Issues'],
    [['D'], 'Place a device'],
    [['C'], 'Connect two devices'],
    [['R'], 'Add a single run'],
    [['L'], 'Device library'],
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
    tab = name; localSet('ofp.tab', tab);
    renderView();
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
        '1': () => showTab('diagram'), '2': () => showTab('map'), '3': () => showTab('issues'),
        d: () => project.locations.length ? placeForm() : toast('Add a location first.'),
        c: () => project.locations.length > 1 ? connectForm() : toast('Add a second location first.'),
        r: () => project.locations.length > 1 ? singleRunForm() : toast('Add a second location first.'),
        l: () => libraryForm(),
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
let live = false, phoneBase = location.origin;
function listen() {
    const es = new EventSource('/events');
    es.onopen = () => { live = true; $('#live-dot')?.classList.add('on'); };
    es.onerror = () => { live = false; $('#live-dot')?.classList.remove('on'); };
    es.onmessage = async ev => {
        const m = JSON.parse(ev.data);
        if (m.type === 'library' && m.clientId !== clientId) await loadLibrary();
        // a show added, renamed or deleted elsewhere: refresh the list, stay put
        if (m.type === 'projects') await refreshShowList();
        if (m.type === 'project' && project && m.id === project.id && m.clientId !== clientId && m.rev > (project.rev || 0)) {
            project = await api('GET', `/api/projects/${m.id}`);
            recompute(); resetHistory(); renderAll(); drawPatch();
        }
    };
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
loadLibrary();
listen();
loadProjects().catch(e => { $('#view').innerHTML = `<div class="empty">Could not reach the server: ${esc(e.message)}</div>`; });
