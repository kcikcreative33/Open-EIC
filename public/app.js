// Open EIC - the editor.
import {
    CABLE_KINDS, CONNECTORS, MODES, GRADES, CHANNEL_TYPES, FLOWS, kindOf, channelTypeOf,
    autoAssign, migrateToChannels, connectorAt, converterText, strandName, swatchHTML, cableTitle, connectorText, lengthText, esc, emptyProject,
} from './shared.js';
import { renderDiagram, renderStrandMap, drawFans } from './render.js';
import {
    PORT_DIRS, PORT_COLORS, PORT_COLOR_HEX, placeDevice, planApply, applyPlan, channelFromRow, endOf, deviceStrands, portStrands, rangeText,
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

// Works out the strands and writes them back onto each channel, so a
// channel keeps its strands from then on and only moves when it must.
function recompute() {
    if (!project) return;
    for (const k of ['locations', 'cables', 'channels', 'racks']) project[k] = project[k] || [];
    result = autoAssign(project);
    for (const ch of project.channels) {
        const a = result.assignments[ch.id];
        ch.assigned = a ? [...a.strands] : [];
        if (a && a.moved) toast(`${ch.name || 'A channel'} moved to strands ${a.strands.join(', ')}.`);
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
    const migrated = migrateToChannels(project);
    recompute();
    renderAll();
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
          <div><span class="chip">${used}/${c.strands} used</span> ${bad ? `<span class="chip bad">${bad} bad</span>` : ''}</div>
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
        panel('cables', 'Fiber cables', p.cables.length, cableBody, 'Cable') +
        panel('racks', 'Devices & racks', (p.racks || []).length, racksPanelBody(), 'Device') +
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
      ${pr ? `<div class="msg ${pr.level === 'warn' ? 'warn' : 'err'}">${esc(pr.msg)}</div>` : ''}
    </div>`;
}

// ---- main view -------------------------------------------------------------
function renderView() {
    $$('#tabs .tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
    const errs = result.problems.filter(p => p.level !== 'warn').length;
    const issuesTab = $('#tabs .tab[data-tab="issues"]');
    issuesTab.innerHTML = `Issues${result.problems.length ? `<span class="badge" style="${errs ? '' : 'background:#9a6a00'}">${result.problems.length}</span>` : ''}`;
    const v = $('#view');
    if (tab === 'diagram') { v.innerHTML = renderDiagram(project, result); requestAnimationFrame(() => drawFans(v)); }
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
    $('#modal-back .modal').classList.remove('wide'); $('#modal-ok').textContent = 'Save';
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = html;
    modalSave = onSave;
    $('#modal-back').classList.add('open');
    if (wire) wire($('#modal-body'));
    const first = $('#modal-body input, #modal-body select');
    if (first) first.focus();
}
function closeModal() {
    $('#modal-back').classList.remove('open'); modalSave = null;
    $('#modal-back .modal').classList.remove('wide'); $('#modal-ok').textContent = 'Save';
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

// A channel: its type (which sets the strand count and how they run), the
// fiber it rides, and what it plugs into at each end of that fiber. Its
// strands are the first free ones on the fiber, picked when it is saved.
function channelForm(ch) {
    const isNew = !ch;
    const lastFiber = localGet('ofp.lastFiber', '');
    ch = ch || { type: 'sfp', strands: 2, flow: 'duplex',
        cableId: project.cables.some(c => c.id === lastFiber) ? lastFiber : (project.cables[0] || {}).id || '' };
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
            if (!isNew || !c) { $('#ch-next').textContent = ''; return; }
            const n = parseInt(root.querySelector('[name=strands]').value, 10) || 1;
            const trial = autoAssign({ ...project, channels: [...project.channels, { id: '__new', cableId: c.id, strands: n }] });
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
        };
        if (!base.cableId) { toast('Pick the fiber this channel runs on.'); return false; }
        localSet('ofp.lastFiber', base.cableId);
        if (!isNew) {
            if (ch.cableId !== base.cableId || ch.strands !== strands) ch.assigned = [];
            Object.assign(ch, base); changed(); return;
        }
        const n = Math.max(1, parseInt(val(root, 'count'), 10) || 1);
        const step = (v, i) => (n > 1 && /\d+$/.test(v) ? v.replace(/\d+$/, m => String(+m + i)) : v);
        const t = channelTypeOf(base.type);
        for (let i = 0; i < n; i++) {
            project.channels.push({ ...base, id: uid(), assigned: [],
                name: n > 1 ? `${base.name || t.short} ${i + 1}` : (base.name || `${t.short} ${project.channels.length + 1}`),
                aPort: step(base.aPort, i), bPort: step(base.bPort, i) });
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

// ---- device library and placed devices --------------------------------------
// The library is shared by every show (saved on the server). A show places
// devices at a location, then "Apply fiber" numbers their strands.
let library = [];
const picked = new Set();
async function loadLibrary() {
    try { library = (await api('GET', '/api/library')).devices || []; } catch { library = []; }
}
async function saveLibrary() {
    try { await api('PUT', '/api/library', { devices: library }); } catch (e) { toast(`Library not saved: ${e.message}`); }
}
const libDevice = id => library.find(d => d.id === id);

function rackCard(r) {
    const chs = project.channels.filter(ch => ch.rackId === r.id);
    const byCable = {};
    chs.forEach(ch => { (byCable[ch.cableId] = byCable[ch.cableId] || []).push(...(ch.assigned || [])); });
    const on = Object.entries(byCable).map(([cid, s]) => {
        const c = project.cables.find(x => x.id === cid);
        return `<span class="chip">${esc(c ? c.name : 'No fiber')}: ${esc(rangeText(s))}</span>`;
    }).join(' ');
    const colors = r.ports.filter(p => p.color).map(p => `<i class="sw" title="${esc(p.name)}" style="background:${PORT_COLOR_HEX[p.color] || '#777'}"></i>`).join('');
    return `<div class="card rack-card${picked.has(r.id) ? ' picked' : ''}" data-edit-rack="${esc(r.id)}">
      <div class="top"><input type="checkbox" data-pick-rack="${esc(r.id)}"${picked.has(r.id) ? ' checked' : ''} title="Select to apply a fiber">
        <span class="name">${esc(r.name)}</span>
        <span class="acts"><button class="btn btn-icon" data-dup-rack="${esc(r.id)}" title="Duplicate">⧉</button>
        <button class="btn btn-icon btn-danger" data-del-rack="${esc(r.id)}" title="Remove">✕</button></span></div>
      <div class="sub">${esc(r.deviceName || '')} · ${r.ports.length} port${r.ports.length === 1 ? '' : 's'} · ${deviceStrands(r)} strands ${colors}</div>
      <div class="sub">${esc(locName(r.locId))} → ${esc(r.farName || locName(r.farLocId))}${r.farName && r.farLocId && r.farName !== locName(r.farLocId) ? ` (${esc(locName(r.farLocId))})` : ''}</div>
      <div>${on || '<span class="chip">Not on a fiber yet</span>'}</div>
    </div>`;
}

function racksPanelBody() {
    const racks = project.racks || [];
    if (!racks.length) return '<div class="empty">Place a device or rack from your library (a CV Shed, a BiDi SFP…), then tick it and apply a fiber.</div>';
    const n = racks.filter(r => picked.has(r.id)).length;
    return `<div class="hint"><button class="btn btn-sm btn-primary" data-apply-fiber="1"${n ? '' : ' disabled'}>Apply fiber${n ? ` to ${n} selected` : ''}…</button>
        Tick the devices to put on one fiber. Strands are numbered TX first, then RX, BiDi, then pairs.</div>`
        + racks.map(rackCard).join('');
}

// Place (or edit) a device from the library in this show.
function placeForm(r) {
    const isNew = !r;
    if (!library.length) return toast('The device library is empty. Add a device to it first.');
    r = r || { deviceId: library[0].id, name: '', locId: project.locations[0]?.id || '', farLocId: project.locations[1]?.id || '', farName: '', farDeviceId: '' };
    const devOpts = sel => library.map(d => opt(d.id, `${d.name}${d.kind === 'rack' ? ' (rack)' : ''} · ${deviceStrands(d)} strands`, sel)).join('');
    const html = `
      ${isNew ? `<label class="f full"><span>Device</span><select name="deviceId">${devOpts(r.deviceId)}</select></label>`
        : `<p class="hint full">${esc(r.deviceName)} · ${r.ports.length} ports. Its ports are a copy from the library: <button type="button" class="btn btn-sm" id="btn-refresh-ports">Reload ports from the library</button></p>`}
      <label class="f full"><span>Name in this show</span><input type="text" name="name" value="${esc(r.name)}" placeholder="e.g. CV Shed 1"></label>
      <label class="f"><span>Location</span><select name="locId">${locOptions(r.locId)}</select></label>
      <label class="f"><span>Far end location</span><select name="farLocId">${locOptions(r.farLocId, '— any —')}</select></label>
      <label class="f"><span>Far end device</span><select name="farDeviceId">${opt('', 'None / not in the library', r.farDeviceId)}${devOpts(r.farDeviceId)}</select></label>
      <label class="f"><span>Far end name</span><input type="text" name="farName" value="${esc(r.farName)}" placeholder="e.g. Truck, CV Shed 2"></label>
      <p class="hint full">At the far end, each port is named the other way round: this rack's SDI TX 1 lands on SDI RX 1 there.</p>
      ${isNew ? `<label class="f"><span>How many</span><input type="number" name="count" min="1" max="24" value="1"></label>
        <p class="hint" style="align-self:end">More than one numbers them (CV Shed 1, CV Shed 2…).</p>` : ''}`;
    const wire = root => {
        const b = root.querySelector('#btn-refresh-ports');
        if (b) b.onclick = () => {
            const d = libDevice(r.deviceId);
            if (!d) return toast('That device is no longer in the library.');
            r.ports = d.ports.map(p => ({ ...p }));
            toast(`Reloaded ${r.ports.length} ports. Apply the fiber again to renumber.`);
        };
    };
    openModal(isNew ? 'Place a device' : `Edit ${r.name}`, html, root => {
        const locId = val(root, 'locId'), farLocId = val(root, 'farLocId');
        if (!locId) { toast('Pick where the device is.'); return false; }
        if (locId === farLocId) { toast('The far end is a different location.'); return false; }
        const farDeviceId = val(root, 'farDeviceId');
        const farName = val(root, 'farName') || (farDeviceId ? libDevice(farDeviceId)?.name || '' : '') || (farLocId ? locName(farLocId) : '');
        project.racks = project.racks || [];
        if (!isNew) {
            Object.assign(r, { name: val(root, 'name') || r.name, locId, farLocId, farName, farDeviceId });
            refreshRackChannels(r);
            return changed();
        }
        const d = libDevice(val(root, 'deviceId'));
        const n = Math.max(1, parseInt(val(root, 'count'), 10) || 1);
        const base = val(root, 'name') || d.name;
        const already = project.racks.filter(x => x.deviceId === d.id).length;
        for (let i = 0; i < n; i++) {
            const name = n > 1 || already ? `${base} ${already + i + 1}` : base;
            const placed = placeDevice(d, { name, locId, farLocId, farName, farDeviceId });
            project.racks.push(placed);
            picked.add(placed.id);
        }
        changed();
    }, wire);
}

// A device renamed or moved: its channels follow, on the strands they hold.
function refreshRackChannels(r) {
    const chs = project.channels.filter(ch => ch.rackId === r.id);
    if (!chs.length) return;
    const rows = chs.map(ch => ({ rack: r, port: r.ports.find(p => p.id === ch.portId), cableId: ch.cableId, strands: ch.assigned || [] })).filter(x => x.port);
    const fresh = rows.map(row => channelFromRow(project, row));
    project.channels = project.channels.filter(ch => ch.rackId !== r.id);
    project.channels.push(...fresh);
}

// Apply a fiber to the ticked devices: pick the fiber, see the numbering,
// confirm. If it won't fit, it stops and says so; a second fiber is used
// only when picked here.
function applyFiberForm() {
    const racks = (project.racks || []).filter(r => picked.has(r.id));
    if (!racks.length) return toast('Tick the devices to put on the fiber first.');
    const fits = c => racks.every(r => endOf(c, r));
    const cables = project.cables.filter(fits);
    if (!cables.length) {
        return toast(`No fiber runs between ${locName(racks[0].locId)} and ${racks[0].farLocId ? locName(racks[0].farLocId) : 'another location'}. Add one under Fiber cables.`);
    }
    const cableOpt = (sel, blank) => (blank ? opt('', blank, sel) : '') + cables.map(c => opt(c.id, `${c.name} · ${cableTitle(c)} · ${locName(c.fromLoc)} ⇄ ${locName(c.toLoc)}`, sel)).join('');
    const had = project.channels.filter(ch => racks.some(r => r.id === ch.rackId));
    const first = had[0]?.cableId && cables.some(c => c.id === had[0].cableId) ? had[0].cableId : cables[0].id;
    const html = `
      <p class="hint full">${esc(racks.map(r => r.name).join(', '))}: ${racks.reduce((n, r) => n + deviceStrands(r), 0)} strands.${had.length ? ` Their ${had.length} current channels are replaced.` : ''}</p>
      <label class="f"><span>Fiber</span><select name="cableId">${cableOpt(first)}</select></label>
      <label class="f"><span>Each device starts on</span><select name="align">${opt(2, 'The next free pair', 2)}${opt(12, 'The next 12-strand boundary', 2)}</select></label>
      <div class="full" id="apply-warn"></div>
      <label class="f full" id="split-row" style="display:none"><span>Split onto a second fiber</span><select name="cable2"></select></label>
      <div class="full" id="apply-preview"></div>`;
    let plan = null;
    const wire = root => {
        const sel = root.querySelector('[name=cableId]'), sel2 = root.querySelector('[name=cable2]'), al = root.querySelector('[name=align]');
        const draw = () => {
            const ids = [sel.value, sel2.value].filter(Boolean);
            plan = planApply(project, racks, ids, { align: +al.value });
            const one = planApply(project, racks, [sel.value], { align: +al.value });
            const c = project.cables.find(x => x.id === sel.value);
            const others = cables.filter(x => x.id !== sel.value);
            root.querySelector('#split-row').style.display = one.fits ? 'none' : '';
            if (one.fits) sel2.value = '';
            const keep2 = sel2.value;
            sel2.innerHTML = opt('', '— don\'t split —', keep2) + others.map(x => opt(x.id, `${x.name} · ${cableTitle(x)}`, keep2)).join('');
            const warn = root.querySelector('#apply-warn');
            warn.innerHTML = one.fits ? ''
                : `<div class="msg err">Not enough strands: ${esc(racks.length === 1 ? racks[0].name : 'these devices')} need${racks.length === 1 ? 's' : ''} ${one.needed}, and ${esc(c.name)} has ${one.free} free. ${others.length ? 'Pick a second fiber to split onto, or a bigger fiber.' : 'Pick a bigger fiber, or add a second fiber between these locations to split onto.'}</div>`;
            if (plan.fits && plan.split) warn.innerHTML += '<div class="msg warn">This splits the devices across two fibers.</div>';
            plan.problems.forEach(m => { warn.innerHTML += `<div class="msg err">${esc(m)}</div>`; });
            const rows = plan.rows.map(x => {
                const cab = project.cables.find(y => y.id === x.cableId);
                const strands = x.strands.map(s => `${swatchHTML(s, cab)}${esc(strandName(s, cab))}`).join(' · ');
                return `<tr><td>${esc(x.rack.name)}</td><td>${esc(x.port.name)}</td><td>${esc(PORT_DIRS[x.port.dir]?.short || '')}</td>
                    <td>${cab ? esc(cab.name) : '<b>none</b>'}</td><td>${strands || '<b>won\'t fit</b>'}</td></tr>`;
            }).join('');
            root.querySelector('#apply-preview').innerHTML = `<table class="ports-table preview"><thead><tr><th>Device</th><th>Port</th><th>Way</th><th>Fiber</th><th>Strands</th></tr></thead><tbody>${rows}</tbody></table>`;
        };
        sel.onchange = draw; sel2.onchange = draw; al.onchange = draw;
        draw();
    };
    openModal('Apply fiber', html, () => {
        if (!plan || !plan.fits) { toast('It doesn\'t fit. Pick a bigger fiber, or a second fiber to split onto.'); return false; }
        if (plan.problems.length) { toast(plan.problems[0]); return false; }
        const made = applyPlan(project, plan);
        toast(`${made.length} channel${made.length === 1 ? '' : 's'} on ${[...new Set(made.map(ch => project.cables.find(c => c.id === ch.cableId)?.name))].join(' and ')}.`);
        picked.clear();
        changed();
    }, wire);
    $('#modal-back .modal').classList.add('wide');
    $('#modal-ok').textContent = 'Apply';
}

// The library: every device, and an editor for its ports.
function libraryForm() {
    const list = library.map(d => `<div class="card" data-lib-edit="${esc(d.id)}">
        <div class="top"><span class="name">${esc(d.name)}</span>
          <span class="acts"><button type="button" class="btn btn-icon" data-lib-dup="${esc(d.id)}" title="Duplicate">⧉</button>
          <button type="button" class="btn btn-icon btn-danger" data-lib-del="${esc(d.id)}" title="Remove">✕</button></span></div>
        <div class="sub">${d.kind === 'rack' ? 'Rack' : 'Single channel'} · ${d.ports.length} port${d.ports.length === 1 ? '' : 's'} · ${deviceStrands(d)} strands${d.notes ? ` · ${esc(d.notes)}` : ''}</div></div>`).join('');
    const html = `<div class="full lib-list">${list || '<div class="empty">No devices yet.</div>'}</div>
        <div class="full"><button type="button" class="btn btn-sm" data-lib-new="rack">+ New rack</button> <button type="button" class="btn btn-sm" data-lib-new="single">+ New single channel</button></div>`;
    openModal('Device library', html, () => {}, root => {
        root.onclick = async e => {
            const b = e.target.closest('[data-lib-new],[data-lib-dup],[data-lib-del],[data-lib-edit]');
            if (!b) return;
            const d = b.dataset;
            if (d.libNew) return deviceForm(null, d.libNew);
            if (d.libDup) {
                const src = libDevice(d.libDup);
                library.push({ ...structuredClone(src), id: uid(), name: `${src.name} copy`, builtin: false, ports: src.ports.map(p => ({ ...p, id: uid() })) });
                await saveLibrary(); return libraryForm();
            }
            if (d.libDel) {
                const src = libDevice(d.libDel);
                if (!confirm(`Remove ${src.name} from the library? Devices already placed in shows keep their ports.`)) return;
                library = library.filter(x => x.id !== d.libDel);
                await saveLibrary(); return libraryForm();
            }
            if (d.libEdit) deviceForm(libDevice(d.libEdit));
        };
    });
    $('#modal-ok').textContent = 'Done';
    $('#modal-back .modal').classList.add('wide');
}

function deviceForm(dev, kind) {
    const isNew = !dev;
    const d = dev ? structuredClone(dev) : { id: uid(), name: '', kind: kind || 'rack', notes: '', ports: [] };
    if (!d.ports.length) d.ports.push({ id: uid(), name: d.kind === 'rack' ? 'Port 1' : 'Port', type: 'sdi', dir: 'tx', strands: 1, connector: 'ST', equip: '', color: '' });
    const typeOpts = sel => CHANNEL_TYPES.map(t => opt(t.id, t.short, sel)).join('');
    const connOpts = (sel, blank) => (blank ? opt('', blank, sel) : '') + CONNECTORS.map(x => opt(x, x, sel)).join('');
    const row = (p, i) => `<tr data-i="${i}">
        <td><input type="text" data-k="name" value="${esc(p.name)}"></td>
        <td><select data-k="type">${typeOpts(p.type)}</select></td>
        <td><select data-k="dir">${Object.entries(PORT_DIRS).map(([k, v]) => opt(k, v.short, p.dir)).join('')}</select></td>
        <td class="num">${portStrands(p)}</td>
        <td><select data-k="connector">${connOpts(p.connector)}</select></td>
        <td><select data-k="equip">${connOpts(p.equip, 'Same')}</select></td>
        <td><select data-k="color">${Object.entries(PORT_COLORS).map(([k, v]) => opt(k, v, p.color)).join('')}</select></td>
        <td><input type="text" data-k="note" value="${esc(p.note || '')}" placeholder="e.g. 12G-SDI"></td>
        <td class="acts"><button type="button" class="btn btn-icon" data-up="${i}" title="Move up">↑</button><button type="button" class="btn btn-icon" data-copy="${i}" title="Duplicate (numbers step up)">⧉</button><button type="button" class="btn btn-icon btn-danger" data-rm="${i}" title="Remove">✕</button></td></tr>`;
    const html = `
      <label class="f"><span>Name</span><input type="text" name="name" value="${esc(d.name)}" placeholder="e.g. CV Shed"></label>
      <label class="f"><span>Kind</span><select name="kind">${opt('rack', 'Rack (many ports)', d.kind)}${opt('single', 'Single channel', d.kind)}</select></label>
      <label class="f full"><span>Notes</span><input type="text" name="notes" value="${esc(d.notes || '')}"></label>
      <div class="full"><div class="lbl" style="margin-bottom:4px">Ports, in panel order. TX sends out of this rack, RX comes into it. Connector is the panel the fiber plugs into; "Gear" is what the equipment uses when the panel converts it (a BiDi SFP is LC behind an ST panel).</div>
        <table class="ports-table"><thead><tr><th>Port</th><th>Signal</th><th>Way</th><th>Strands</th><th>Connector</th><th>Gear</th><th>Colour</th><th>Note</th><th></th></tr></thead><tbody id="ports-body"></tbody></table>
        <div style="margin-top:6px;display:flex;gap:6px;align-items:center;flex-wrap:wrap"><button type="button" class="btn btn-sm" id="port-add">+ Port</button>
        <span class="hint">Add the ports of</span><select id="port-from">${library.filter(x => x.id !== d.id).map(x => opt(x.id, x.name, '')).join('')}</select>
        <span class="hint">×</span><input type="number" id="port-from-n" min="1" max="48" value="1" style="width:54px"><button type="button" class="btn btn-sm" id="port-from-add">Add</button></div>
        <p class="hint" id="port-total"></p></div>`;
    const wire = root => {
        const body = root.querySelector('#ports-body');
        const draw = () => {
            body.innerHTML = d.ports.map(row).join('');
            root.querySelector('#port-total').textContent = `${d.ports.length} port${d.ports.length === 1 ? '' : 's'}, ${deviceStrands(d)} strands.`;
        };
        body.oninput = body.onchange = e => {
            const tr = e.target.closest('tr[data-i]'); const k = e.target.dataset.k;
            if (!tr || !k) return;
            const p = d.ports[+tr.dataset.i];
            p[k] = e.target.value;
            if (k === 'dir') { p.strands = PORT_DIRS[p.dir].strands; tr.querySelector('.num').textContent = p.strands; root.querySelector('#port-total').textContent = `${d.ports.length} ports, ${deviceStrands(d)} strands.`; }
            if (k === 'type' && e.type === 'change') {
                const t = channelTypeOf(p.type);
                const dir = t.flow === 'bidi' ? 'bidi' : t.strands >= 2 ? 'duplex' : p.dir === 'rx' ? 'rx' : 'tx';
                p.dir = dir; p.strands = PORT_DIRS[dir].strands; draw();
            }
        };
        body.onclick = e => {
            const b = e.target.closest('button'); if (!b) return;
            const bump = v => (/\d+$/.test(v || '') ? v.replace(/\d+$/, m => String(+m + 1)) : `${v} 2`);
            if (b.dataset.rm != null) d.ports.splice(+b.dataset.rm, 1);
            if (b.dataset.up != null && +b.dataset.up > 0) { const i = +b.dataset.up; [d.ports[i - 1], d.ports[i]] = [d.ports[i], d.ports[i - 1]]; }
            if (b.dataset.copy != null) { const i = +b.dataset.copy; d.ports.splice(i + 1, 0, { ...d.ports[i], id: uid(), name: bump(d.ports[i].name) }); }
            draw();
        };
        root.querySelector('#port-add').onclick = () => {
            const last = d.ports[d.ports.length - 1];
            d.ports.push(last ? { ...last, id: uid(), name: /\d+$/.test(last.name) ? last.name.replace(/\d+$/, m => String(+m + 1)) : `${last.name} 2` }
                : { id: uid(), name: 'Port 1', type: 'sdi', dir: 'tx', strands: 1, connector: 'ST', equip: '', color: '' });
            draw();
        };
        root.querySelector('#port-from-add').onclick = () => {
            const src = libDevice(root.querySelector('#port-from').value); if (!src) return;
            const n = Math.max(1, parseInt(root.querySelector('#port-from-n').value, 10) || 1);
            for (let i = 1; i <= n; i++) src.ports.forEach(p => d.ports.push({ ...p, id: uid(), name: n > 1 || src.ports.length === 1 ? `${p.name} ${i}` : p.name }));
            draw();
        };
        draw();
    };
    openModal(isNew ? `New ${d.kind === 'rack' ? 'rack' : 'single channel'}` : `Edit ${d.name}`, html, async root => {
        d.name = val(root, 'name');
        if (!d.name) { toast('Give the device a name.'); return false; }
        d.kind = val(root, 'kind'); d.notes = val(root, 'notes');
        d.ports = d.ports.filter(p => p.name.trim());
        if (!d.ports.length) { toast('A device needs at least one port.'); return false; }
        const i = library.findIndex(x => x.id === d.id);
        if (i >= 0) library[i] = d; else library.push(d);
        await saveLibrary();
        setTimeout(libraryForm);
    }, wire);
    $('#modal-back .modal').classList.add('wide');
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
        if (d.applyFiber) return applyFiberForm();
        if (d.delRack) {
            const r = project.racks.find(x => x.id === d.delRack);
            const on = project.channels.filter(ch => ch.rackId === r.id).length;
            if (!confirm(on ? `Remove ${r.name} and its ${on} channel${on > 1 ? 's' : ''}?` : `Remove ${r.name}?`)) return;
            project.racks = project.racks.filter(x => x.id !== r.id);
            project.channels = project.channels.filter(ch => ch.rackId !== r.id);
            picked.delete(r.id);
            return changed();
        }
        if (d.dupRack) {
            const r = project.racks.find(x => x.id === d.dupRack);
            const bump = v => (/\d+$/.test(v || '') ? v.replace(/\d+$/, m => String(+m + 1)) : `${v} 2`);
            const copy = { ...structuredClone(r), id: uid(), name: bump(r.name) };
            project.racks.splice(project.racks.indexOf(r) + 1, 0, copy);
            picked.add(copy.id);
            return changed();
        }
        if (d.add === 'channels') return project.cables.length ? channelForm() : toast('Add a fiber cable first.');
        if (d.delLoc) {
            const used = project.cables.some(c => c.fromLoc === d.delLoc || c.toLoc === d.delLoc);
            if (used && !confirm('Cables run to this location. Remove it anyway? They will need a new location.')) return;
            project.locations = project.locations.filter(x => x.id !== d.delLoc);
            project.cables.forEach(c => { if (c.fromLoc === d.delLoc) c.fromLoc = ''; if (c.toLoc === d.delLoc) c.toLoc = ''; });
            return changed();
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
        if (d.delCh) { project.channels = project.channels.filter(x => x.id !== d.delCh); return changed(); }
        if (d.dupCh) {
            const x = project.channels.find(v => v.id === d.dupCh);
            const bump = v => (/\d+$/.test(v || '') ? v.replace(/\d+$/, m => String(+m + 1)) : v);
            const copy = { ...x, id: uid(), assigned: [], name: /\d+$/.test(x.name) ? bump(x.name) : `${x.name} 2`, aPort: bump(x.aPort), bPort: bump(x.bPort) };
            project.channels.splice(project.channels.indexOf(x) + 1, 0, copy);
            return changed();
        }
        return;
    }
    if (t.dataset.pickRack) {
        t.checked ? picked.add(t.dataset.pickRack) : picked.delete(t.dataset.pickRack);
        return renderSidebar();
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
document.addEventListener('toggle', e => { if (e.target.classList?.contains('tbfields')) localSet('ofp.tbopen', e.target.open ? '1' : ''); }, true);

$('#btn-library').onclick = () => libraryForm();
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
        if (m.type === 'library' && m.clientId !== clientId) await loadLibrary();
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
