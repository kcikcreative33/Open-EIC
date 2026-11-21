// Open EIC - the editor.
import {
    CABLE_KINDS, CONNECTORS, MODES, GRADES, DEVICE_TYPES, FLOWS, kindOf, deviceTypeOf,
    autoAssign, strandName, swatchHTML, cableTitle, connectorText, lengthText, esc, emptyProject,
} from './shared.js';
import { renderDiagram, renderStrandMap } from './render.js';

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

let saveTimer = null;
function changed() {
    recompute();
    renderAll();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 250);
}
async function save() {
    if (!project) return;
    try {
        const r = await api('PUT', `/api/projects/${project.id}`, project);
        project.rev = r.rev;
    } catch (e) { toast(`Not saved: ${e.message}`); }
}

function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.style.display = 'block';
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.style.display = 'none'; }, 3200);
}

function recompute() {
    if (!project) return;
    for (const k of ['locations', 'cables', 'devices', 'links']) project[k] = project[k] || [];
    result = autoAssign(project);
    project.placed = Object.fromEntries(Object.entries(result.assignments)
        .map(([id, a]) => [id, { cableId: a.cableId, strands: a.strands }]));
    // A lock that no longer holds is dropped, so the link stays auto.
    for (const pr of result.problems) {
        if (pr.msg.startsWith('Its locked strands')) {
            const l = project.links.find(x => x.id === pr.linkId);
            if (l && l.lock) { delete l.lock; toast(`${l.name || 'A link'} lost its locked strands, so it was re-assigned.`); }
        }
    }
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
    recompute();
    renderAll();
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
          <div><span class="chip">${used}/${c.strands} used</span> ${bad ? `<span class="chip bad">${bad} bad</span>` : ''}</div>
        </div>`;
    }).join('') : '<div class="empty">Add each fiber run: its type, strand count, mode, ends and length.</div>';

    const devBody = p.devices.length ? p.locations.concat([{ id: '', name: 'No location' }]).map(l => {
        const ds = p.devices.filter(d => (d.locationId || '') === l.id);
        if (!ds.length) return '';
        return `<div class="group-label">${esc(l.name)}</div>` + ds.map(d => `
          <div class="card" data-edit-dev="${esc(d.id)}">
            <div class="top"><span class="name">${esc(d.name)}</span>
              <span class="acts"><button class="btn btn-icon" data-dup-dev="${esc(d.id)}" title="Duplicate">⧉</button>
              <button class="btn btn-icon btn-danger" data-del-dev="${esc(d.id)}" title="Remove">✕</button></span></div>
            <div class="sub">${esc([deviceTypeOf(d.type).label, MODES[d.mode]].filter(Boolean).join(' · '))}</div>
          </div>`).join('');
    }).join('') : '<div class="empty">Add what plugs into the fiber at each location: SFPs, switches, BNC converters, cameras, audio…</div>';

    const linkBody = p.links.length ? p.links.map((l, idx) => {
        const a = p.devices.find(d => d.id === l.aDevice), b = p.devices.find(d => d.id === l.bDevice);
        const asg = result.assignments[l.id];
        const pr = result.problems.find(x => x.linkId === l.id);
        const c = asg && p.cables.find(x => x.id === asg.cableId);
        const where = asg ? `<span class="chip">${esc(c.name || cableTitle(c))} · ${asg.strands.map(s => `${swatchHTML(s, c)}${s}`).join(' ')}</span>` : '';
        return `<div class="card ${!asg ? 'err' : pr ? 'warn' : ''}" data-edit-link="${esc(l.id)}">
          <div class="top"><span class="name">${esc(l.name || 'Link')}</span>
            <span class="acts">
              <button class="btn btn-icon" data-move-link="${idx}" data-dir="-1" title="Move up (re-packs: earlier links get the lower strands)">↑</button>
              <button class="btn btn-icon" data-move-link="${idx}" data-dir="1" title="Move down">↓</button>
              ${asg ? `<button class="btn btn-icon" data-lock-link="${esc(l.id)}" title="${l.lock ? 'Unlock: let auto-assign move it' : 'Lock these strands'}">${l.lock ? '🔒' : '🔓'}</button>` : ''}
              <button class="btn btn-icon btn-danger" data-del-link="${esc(l.id)}" title="Remove">✕</button></span></div>
          <div class="sub">${esc(a ? a.name : '?')}${l.aPort ? ` · ${esc(l.aPort)}` : ''} → ${esc(b ? b.name : '?')}${l.bPort ? ` · ${esc(l.bPort)}` : ''}</div>
          <div>${where} <span class="chip">${l.strands} strand${l.strands > 1 ? 's' : ''}</span>${l.lock ? ' <span class="chip lock">locked</span>' : ''}</div>
          ${pr ? `<div class="msg ${pr.level === 'warn' ? 'warn' : 'err'}">${esc(pr.msg)}</div>` : ''}
        </div>`;
    }).join('') : '<div class="empty">Add a link for each signal: pick the device at each end and how many strands it takes (2 for a duplex SFP). Strands are assigned for you.</div>';

    $('#sidebar').innerHTML =
        panel('project', 'Project', null, projectBody) +
        panel('locations', 'Locations', p.locations.length, locBody, 'Location') +
        panel('cables', 'Fiber cables', p.cables.length, cableBody, 'Cable') +
        panel('devices', 'Devices', p.devices.length, devBody, 'Device') +
        panel('links', 'Links (what plugs in)', p.links.length,
            (p.links.length ? '<div class="hint">Links keep their strands as you edit; only a link that has to move moves. <button class="btn btn-sm" data-repack="1">Re-pack in list order</button></div>' : '') + linkBody, 'Link');
}

// ---- main view -------------------------------------------------------------
function renderView() {
    $$('#tabs .tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
    const errs = result.problems.filter(p => p.level !== 'warn').length;
    const issuesTab = $('#tabs .tab[data-tab="issues"]');
    issuesTab.innerHTML = `Issues${result.problems.length ? `<span class="badge" style="${errs ? '' : 'background:#9a6a00'}">${result.problems.length}</span>` : ''}`;
    const v = $('#view');
    if (tab === 'diagram') v.innerHTML = renderDiagram(project, result);
    else if (tab === 'map') v.innerHTML = renderStrandMap(project, result, { editable: true });
    else {
        v.innerHTML = `<div class="issues">${result.problems.length ? result.problems.map(pr => {
            const l = project.links.find(x => x.id === pr.linkId);
            return `<div class="card ${pr.level === 'warn' ? 'warn' : 'err'}" data-edit-link="${esc(pr.linkId)}">
                <div class="top"><span class="name">${esc(l ? l.name : 'Link')}</span></div>
                <div class="msg ${pr.level === 'warn' ? 'warn' : 'err'}">${esc(pr.msg)}</div></div>`;
        }).join('') : '<div class="empty">No issues. Every link has its strands.</div>'}</div>`;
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
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = html;
    modalSave = onSave;
    $('#modal-back').classList.add('open');
    if (wire) wire($('#modal-body'));
    const first = $('#modal-body input, #modal-body select');
    if (first) first.focus();
}
function closeModal() { $('#modal-back').classList.remove('open'); modalSave = null; }
$('#modal-cancel').onclick = closeModal;
$('#modal-ok').onclick = () => { if (modalSave && modalSave($('#modal-body')) !== false) closeModal(); };
$('#modal-back').addEventListener('keydown', e => {
    if (e.key === 'Escape') closeModal();
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') $('#modal-ok').click();
});

const opt = (v, label, sel) => `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(label)}</option>`;
const val = (root, name) => root.querySelector(`[name="${name}"]`).value.trim();

function cableForm(c) {
    const isNew = !c;
    c = c || { kind: 'tac', strands: 12, mode: 'SM', grade: 'OS2', unit: 'ft', length: '', connA: 'LC duplex', connB: '', bad: [],
        fromLoc: project.locations[0]?.id || '', toLoc: project.locations[1]?.id || '' };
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
        if (!out.name) out.name = `${kindOf(out.kind).short} ${String.fromCharCode(65 + project.cables.length % 26)}`;
        const i = project.cables.findIndex(x => x.id === out.id);
        if (i >= 0) project.cables[i] = out; else project.cables.push(out);
        changed();
    }, wire);
}

function deviceForm(d) {
    const isNew = !d;
    d = d || { type: 'sfp', locationId: project.locations[0]?.id || '', mode: '' };
    const html = `
      <label class="f full"><span>Name</span><input type="text" name="name" value="${esc(d.name || '')}" placeholder="e.g. CCU 1, Core switch, Router"></label>
      <label class="f"><span>Type</span><select name="type">${DEVICE_TYPES.map(t => opt(t.id, t.label, d.type)).join('')}</select></label>
      <label class="f"><span>Location</span><select name="locationId">${locOptions(d.locationId)}</select></label>
      <label class="f"><span>Model</span><input type="text" name="model" value="${esc(d.model || '')}" placeholder="e.g. NovaPro UHD Jr, CVT4K-S"></label>
      <label class="f"><span>Optics need</span><select name="mode">${opt('', 'Any fiber', d.mode)}${opt('SM', 'Single mode only', d.mode)}${opt('MM', 'Multimode only', d.mode)}</select></label>
      ${isNew ? '<label class="f"><span>How many</span><input type="number" name="count" min="1" max="64" value="1"></label>' : ''}
      <label class="f full"><span>Notes</span><input type="text" name="notes" value="${esc(d.notes || '')}"></label>
      ${isNew ? '<p class="hint full">More than one numbers them: CCU 1, CCU 2…</p>' : ''}`;
    openModal(isNew ? 'New device' : `Edit ${d.name}`, html, root => {
        const name = val(root, 'name') || deviceTypeOf(val(root, 'type')).label;
        const base = { type: val(root, 'type'), locationId: val(root, 'locationId'), mode: val(root, 'mode'), model: val(root, 'model'), notes: val(root, 'notes') };
        if (!isNew) { Object.assign(d, base, { name }); changed(); return; }
        const n = Math.max(1, parseInt(val(root, 'count'), 10) || 1);
        for (let i = 1; i <= n; i++) project.devices.push({ id: uid(), name: n > 1 ? `${name} ${i}` : name, ...base });
        changed();
    });
}

function devOptions(sel) {
    return `<option value="">— device —</option>` + project.locations.concat([{ id: '', name: 'No location' }]).map(l => {
        const ds = project.devices.filter(d => (d.locationId || '') === l.id);
        return ds.length ? `<optgroup label="${esc(l.name)}">${ds.map(d => opt(d.id, d.name, sel)).join('')}</optgroup>` : '';
    }).join('');
}

function linkForm(l) {
    const isNew = !l;
    l = l || { strands: 2, flow: 'duplex', aDevice: '', bDevice: '', cableId: '' };
    const cableOpts = opt('', 'Auto (any cable between the two)', l.cableId) + project.cables.map(c => opt(c.id, `${c.name} · ${cableTitle(c)}`, l.cableId)).join('');
    const html = `
      <label class="f full"><span>Signal name</span><input type="text" name="name" value="${esc(l.name || '')}" placeholder="e.g. Cam 1, Dante primary, Processor A"></label>
      <label class="f"><span>A end device</span><select name="aDevice">${devOptions(l.aDevice)}</select></label>
      <label class="f"><span>A end port</span><input type="text" name="aPort" value="${esc(l.aPort || '')}" placeholder="e.g. SFP 1, OPT 1"></label>
      <label class="f"><span>B end device</span><select name="bDevice">${devOptions(l.bDevice)}</select></label>
      <label class="f"><span>B end port</span><input type="text" name="bPort" value="${esc(l.bPort || '')}" placeholder="e.g. Port 24"></label>
      <label class="f"><span>Strands grouped</span><input type="number" name="strands" min="1" max="48" value="${l.strands}"></label>
      <label class="f"><span>How they run</span><select name="flow">${Object.entries(FLOWS).map(([k, v]) => opt(k, v, l.flow)).join('')}</select></label>
      <label class="f full"><span>Cable</span><select name="cableId">${cableOpts}</select></label>
      ${isNew ? `<label class="f"><span>How many links</span><input type="number" name="count" min="1" max="96" value="1"></label>
        <p class="hint" style="align-self:end">More than one numbers them (Cam 1, Cam 2…) and steps the ports when they end in a number.</p>` : ''}`;
    const wire = root => {
        root.querySelector('[name=aDevice]').onchange = e => {
            const d = project.devices.find(x => x.id === e.target.value);
            if (!d || !isNew) return;
            const t = deviceTypeOf(d.type);
            root.querySelector('[name=strands]').value = t.strands;
            root.querySelector('[name=flow]').value = t.flow;
        };
    };
    openModal(isNew ? 'New link' : `Edit ${l.name || 'link'}`, html, root => {
        const strands = Math.max(1, parseInt(val(root, 'strands'), 10) || 1);
        const base = {
            name: val(root, 'name'), aDevice: val(root, 'aDevice'), bDevice: val(root, 'bDevice'),
            aPort: val(root, 'aPort'), bPort: val(root, 'bPort'), strands, flow: val(root, 'flow'), cableId: val(root, 'cableId'),
        };
        if (!base.aDevice || !base.bDevice) { toast('Pick a device at both ends.'); return false; }
        if (!isNew) {
            if (l.lock && (l.strands !== strands || l.aDevice !== base.aDevice || l.bDevice !== base.bDevice)) delete l.lock;
            Object.assign(l, base); changed(); return;
        }
        const n = Math.max(1, parseInt(val(root, 'count'), 10) || 1);
        const step = (s, i) => (n > 1 && /\d+$/.test(s) ? s.replace(/\d+$/, m => String(+m + i)) : s);
        for (let i = 0; i < n; i++) {
            project.links.push({ ...base, id: uid(),
                name: n > 1 ? `${base.name || 'Link'} ${i + 1}` : (base.name || `Link ${project.links.length + 1}`),
                aPort: step(base.aPort, i), bPort: step(base.bPort, i) });
        }
        changed();
    }, wire);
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
            if (!confirm('Re-pack every unlocked link from strand 1 in list order? Strands already patched may move.')) return;
            project.placed = {};
            toast('Re-packed in list order.');
            return changed();
        }
        if (d.add === 'locations') {
            project.locations.push({ id: uid(), name: `Location ${project.locations.length + 1}`, where: '' });
            changed();
            setTimeout(() => { const ins = $$('#sidebar [data-loc-field="name"]'); const el = ins[ins.length - 1]; if (el) { el.focus(); el.select(); } });
            return;
        }
        if (d.add === 'cables') return project.locations.length < 2 ? toast('Add at least two locations first.') : cableForm();
        if (d.add === 'devices') return project.locations.length ? deviceForm() : toast('Add a location first.');
        if (d.add === 'links') return project.devices.length < 2 ? toast('Add a device at each end first.') : linkForm();
        if (d.delLoc) {
            const used = project.cables.some(c => c.fromLoc === d.delLoc || c.toLoc === d.delLoc) || project.devices.some(x => x.locationId === d.delLoc);
            if (used && !confirm('Cables or devices use this location. Remove it anyway? They will need a new location.')) return;
            project.locations = project.locations.filter(x => x.id !== d.delLoc);
            project.cables.forEach(c => { if (c.fromLoc === d.delLoc) c.fromLoc = ''; if (c.toLoc === d.delLoc) c.toLoc = ''; });
            project.devices.forEach(x => { if (x.locationId === d.delLoc) x.locationId = ''; });
            return changed();
        }
        if (d.delCable) {
            if (!confirm('Remove this cable? Links on it will be re-assigned.')) return;
            project.cables = project.cables.filter(x => x.id !== d.delCable);
            project.links.forEach(l => { if (l.cableId === d.delCable) l.cableId = ''; if (l.lock && l.lock.cableId === d.delCable) delete l.lock; });
            return changed();
        }
        if (d.dupCable) {
            const c = project.cables.find(x => x.id === d.dupCable);
            project.cables.push({ ...structuredClone(c), id: uid(), name: `${c.name} copy`, bad: [] });
            return changed();
        }
        if (d.delDev) {
            const n = project.links.filter(l => l.aDevice === d.delDev || l.bDevice === d.delDev).length;
            if (n && !confirm(`${n} link${n > 1 ? 's use' : ' uses'} this device. Remove the device and ${n > 1 ? 'those links' : 'that link'}?`)) return;
            project.devices = project.devices.filter(x => x.id !== d.delDev);
            project.links = project.links.filter(l => l.aDevice !== d.delDev && l.bDevice !== d.delDev);
            return changed();
        }
        if (d.dupDev) {
            const x = project.devices.find(v => v.id === d.dupDev);
            project.devices.push({ ...x, id: uid(), name: /\d+$/.test(x.name) ? x.name.replace(/\d+$/, m => String(+m + 1)) : `${x.name} 2` });
            return changed();
        }
        if (d.delLink) { project.links = project.links.filter(x => x.id !== d.delLink); return changed(); }
        if (d.lockLink) {
            const l = project.links.find(x => x.id === d.lockLink);
            const asg = result.assignments[l.id];
            if (l.lock) delete l.lock; else if (asg) l.lock = { cableId: asg.cableId, strands: [...asg.strands] };
            return changed();
        }
        if (d.moveLink != null) {
            const i = +d.moveLink, j = i + +d.dir;
            if (j < 0 || j >= project.links.length) return;
            [project.links[i], project.links[j]] = [project.links[j], project.links[i]];
            project.placed = {};
            return changed();
        }
        return;
    }
    const card = t.closest('[data-edit-cable],[data-edit-dev],[data-edit-link]');
    if (card) {
        if (card.dataset.editCable) cableForm(project.cables.find(x => x.id === card.dataset.editCable));
        if (card.dataset.editDev) deviceForm(project.devices.find(x => x.id === card.dataset.editDev));
        if (card.dataset.editLink) linkForm(project.links.find(x => x.id === card.dataset.editLink));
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

$('#view').addEventListener('click', e => {
    const row = e.target.closest('tr[data-cable]');
    if (row) {
        const c = project.cables.find(x => x.id === row.dataset.cable);
        const s = +row.dataset.strand;
        const bad = new Set((c.bad || []).map(Number));
        if (bad.has(s)) bad.delete(s); else bad.add(s);
        c.bad = [...bad].sort((x, y) => x - y);
        toast(`${c.name} ${strandName(s, c)} marked ${bad.has(s) ? 'bad' : 'good'}.`);
        return changed();
    }
    const card = e.target.closest('[data-edit-link]');
    if (card) linkForm(project.links.find(x => x.id === card.dataset.editLink));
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
});
window.addEventListener('afterprint', () => renderView());
document.addEventListener('toggle', e => { if (e.target.classList?.contains('tbfields')) localSet('ofp.tbopen', e.target.open ? '1' : ''); }, true);

$('#project-select').onchange = e => openProject(e.target.value);
$('#btn-new').onclick = async () => {
    const name = prompt('Name of the new show:', 'Untitled show');
    if (name == null) return;
    const p = await api('POST', '/api/projects', { project: emptyProject(name || 'Untitled show') });
    await loadProjects(p.id);
};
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
        if (!Array.isArray(data.cables) || !Array.isArray(data.links)) throw new Error('not an Open EIC file');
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
    $('#lan').innerHTML = `<span class="dot" id="live-dot"></span>` + (u
        ? `Phone view on your network: <a href="${esc(u.url)}/view" target="_blank">${esc(u.url)}/view</a>`
        : `Phone view: <a href="/view" target="_blank">/view</a> (no network found)`);
    $('#live-dot').classList.toggle('on', live);
    $('#lan').title = info.urls.map(x => `${x.iface}: ${x.url}/view`).join('\n');
}
let live = false;
function listen() {
    const es = new EventSource('/events');
    es.onopen = () => { live = true; $('#live-dot')?.classList.add('on'); };
    es.onerror = () => { live = false; $('#live-dot')?.classList.remove('on'); };
    es.onmessage = async ev => {
        const m = JSON.parse(ev.data);
        if (m.type === 'project' && project && m.id === project.id && m.clientId !== clientId && m.rev > (project.rev || 0)) {
            project = await api('GET', `/api/projects/${m.id}`);
            recompute(); renderAll();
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
    const dev = (name, type, loc) => ({ id: uid(), name, type, locationId: loc.id, mode: '' });
    const ccus = [1, 2, 3].map(i => dev(`CCU ${i}`, 'ccu', shed));
    const base = [1, 2, 3].map(i => dev(`Base station ${i}`, 'ccu', truck));
    const shedSw = dev('Shed switch', 'switch', shed), truckSw = dev('Core switch', 'switch', truck);
    const fohSw = dev('FOH switch', 'switch', foh), fohDante = dev('Dante FOH', 'audio', foh), truckDante = dev('Dante truck', 'audio', truck);
    const sdiTx = dev('Program return', 'sdi', truck), sdiRx = dev('Shed monitor', 'sdi', shed);
    project.devices.push(...ccus, ...base, shedSw, truckSw, fohSw, fohDante, truckDante, sdiTx, sdiRx);
    const link = (name, a, ap, b, bp, strands = 2, flow = 'duplex') => ({ id: uid(), name, aDevice: a.id, aPort: ap, bDevice: b.id, bPort: bp, strands, flow, cableId: '' });
    project.links.push(
        ...[0, 1, 2].map(i => link(`Cam ${i + 1}`, ccus[i], 'Fiber', base[i], 'Fiber')),
        link('Network', shedSw, 'SFP 1', truckSw, 'SFP 1'),
        link('Network', fohSw, 'SFP 1', truckSw, 'SFP 2'),
        link('Dante pri', fohDante, 'SFP A', truckDante, 'SFP A'),
        link('Program return', sdiTx, 'Out', sdiRx, 'In', 1, 'a2b'),
    );
    project.name = project.name === 'Untitled show' ? 'Demo show' : project.name;
    changed();
}

// ---- start -------------------------------------------------------------------
showLan().catch(() => {});
listen();
loadProjects().catch(e => { $('#view').innerHTML = `<div class="empty">Could not reach the server: ${esc(e.message)}</div>`; });
