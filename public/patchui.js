// Patch mode, shared by the planner window and the phone page. Pick a fiber,
// pick the end you're standing at, then step through that end's patches one
// at a time. Each end of a channel is checked off on its own, so one person
// can patch each end at once.
import {
    patchOrder, inputEnd, linkEndAtCableEnd, connectorAt, converterText, strandName, strandSwatch, strandRole,
    channelTypeOf, cableTitle, lengthText, esc, endPatched, patchKey,
} from './shared.js';

const CSS = `
.pu { color:var(--pu-text,#f0f0f0); font:15px/1.35 -apple-system,'Segoe UI',system-ui,sans-serif; display:flex; flex-direction:column; min-height:100%; }
.pu-nav { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:12px 16px; border-bottom:1px solid rgba(0,0,0,.6); }
.pu-nav h2 { margin:0; font-size:14px; letter-spacing:.12em; flex:1; min-width:120px; }
.pu-nav button, .pu-foot button, .pu-crumb { font:inherit; font-size:14px; padding:8px 14px; border-radius:6px; border:1px solid #131313; background:#3c3c3c; color:inherit; cursor:pointer; }
.pu-crumb { background:transparent; border-color:rgba(255,255,255,.2); }
.pu-body { flex:1; padding:16px; overflow:auto; }
.pu-ask { font-size:13px; color:#a8a8a8; text-transform:uppercase; letter-spacing:.08em; margin:0 0 10px; }
.pu-big { display:grid; grid-template-columns:repeat(auto-fill,minmax(260px,1fr)); gap:12px; }
.pu-big button { text-align:left; font:inherit; padding:18px 18px; border-radius:10px; border:1px solid #131313; background:linear-gradient(#444,#383838); color:inherit; cursor:pointer; min-height:92px; }
.pu-big button:hover { border-color:#1a9a48; }
.pu-big button b { display:block; font-size:20px; margin-bottom:4px; }
.pu-big button span { display:block; font-size:13px; color:#b8b8b8; }
.pu-big button.all { background:linear-gradient(#1f6e3a,#185c30); }
.pu-big .ends { display:flex; gap:6px; margin-top:8px; flex-wrap:wrap; }
.pu-big .ends i { font-style:normal; font-size:12px; padding:2px 8px; border-radius:9px; background:rgba(0,0,0,.35); }
.pu-big .ends i.ok { background:#1a9a48; color:#fff; }
.pu-bar { height:5px; background:rgba(255,255,255,.08); }
.pu-bar i { display:block; height:100%; background:#1a9a48; transition:width .2s; }
.pu-head { font-size:12px; color:#a8a8a8; text-transform:uppercase; letter-spacing:.07em; }
.pu-name { font-size:22px; font-weight:800; margin:2px 0 14px; display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
.pu-done { font-size:12px; background:#1a9a48; color:#fff; padding:3px 10px; border-radius:10px; letter-spacing:.05em; }
.pu-here { background:#2a2a2a; border:2px solid #555; border-radius:10px; padding:16px; }
.pu-here.ok { border-color:#1a9a48; background:#1f3325; }
.pu-here .dev { font-size:22px; font-weight:800; }
.pu-here .port { font-size:16px; color:#cfcfcf; margin-top:2px; }
.pu-here .conn { font-size:12px; color:#a0a0a0; margin-top:6px; }
.pu-st { display:flex; flex-wrap:wrap; gap:12px; margin-top:12px; }
.pu-st div { display:flex; align-items:center; gap:8px; font-size:22px; font-weight:800; }
.pu-st i { width:30px; height:30px; border-radius:6px; border:1px solid rgba(255,255,255,.4); display:inline-block; }
.pu-st em { font-style:normal; font-size:12px; color:#a0a0a0; font-weight:600; }
.pu-here label { display:block; margin-top:14px; font-size:11px; color:#a0a0a0; text-transform:uppercase; letter-spacing:.06em; }
.pu-here input { width:100%; box-sizing:border-box; margin-top:4px; font:inherit; font-size:17px; padding:9px 10px; border-radius:6px; border:1px solid #131313; background:#1c1c1c; color:inherit; }
.pu-far { margin-top:12px; padding:12px 16px; border-radius:10px; background:rgba(255,255,255,.04); font-size:14px; color:#cfcfcf; }
.pu-far b { color:#fff; }
.pu-far .tick { color:#3fcf6a; font-weight:800; }
.pu-foot { display:grid; grid-template-columns:1fr 1fr 2fr; gap:8px; padding:12px 16px; border-top:1px solid rgba(0,0,0,.6); }
.pu-foot button { font-size:17px; font-weight:700; padding:15px 6px; border-radius:8px; }
.pu-foot button:disabled { opacity:.35; cursor:default; }
.pu-foot .go { background:#1a9a48; border-color:#0f6e31; color:#fff; }
.pu-empty { color:#a0a0a0; text-align:center; padding:40px 10px; }
.pu-hint { font-size:11px; color:#909090; text-align:center; padding:0 16px 10px; }
`;

export function mountPatch(root, opts) {
    // opts: project(), result(), save(chId, body), close?(), extraNav?(), key (localStorage prefix), hint?
    if (!document.getElementById('pu-css')) {
        const st = document.createElement('style'); st.id = 'pu-css'; st.textContent = CSS; document.head.appendChild(st);
    }
    const key = opts.key || 'ofp.pu';
    const ls = { get: k => { try { return localStorage.getItem(`${key}.${k}`) || ''; } catch { return ''; } },
        set: (k, v) => { try { localStorage.setItem(`${key}.${k}`, v); } catch { /* */ } } };
    const st = { cable: ls.get('cable'), end: ls.get('end'), ch: ls.get('ch') };
    const remember = () => { ls.set('cable', st.cable); ls.set('end', st.end); ls.set('ch', st.ch); };

    const P = () => opts.project(), R = () => opts.result();
    const locName = id => ((P().locations || []).find(l => l.id === id) || {}).name || '?';
    const cablesWith = () => {
        const list = patchOrder(P(), R());
        return (P().cables || []).map(c => ({ c, chs: list.filter(ch => R().assignments[ch.id].cableId === c.id) })).filter(x => x.chs.length);
    };
    const linkEnd = (ch, ce) => linkEndAtCableEnd(R().assignments[ch.id], ce);
    const doneAt = (chs, ce) => chs.filter(ch => endPatched(ch, linkEnd(ch, ce))).length;
    const sw = (n, c) => {
        const s = strandSwatch(n, c);
        return `<i style="background:${s.tracer ? `linear-gradient(135deg, ${s.base} 0 38%, ${s.tracer} 38% 62%, ${s.base} 62%)` : s.base}"></i>`;
    };
    const nav = (title, crumbs = '') => `<div class="pu-nav"><h2>${title}</h2>${crumbs}${opts.extraNav ? opts.extraNav() : ''}${opts.close ? '<button data-pu="close" title="Esc">Close</button>' : ''}</div>`;

    function draw() {
        if (!P()) { root.innerHTML = `<div class="pu">${nav('PATCH MODE')}<div class="pu-empty">No show is open yet.</div></div>`; return; }
        const groups = cablesWith();
        const g = groups.find(x => x.c.id === st.cable);
        if (!g) return drawFibers(groups);
        if (st.end !== 'a' && st.end !== 'b') return drawEnds(g);
        return drawStep(g);
    }

    function drawFibers(groups) {
        st.cable = ''; st.end = ''; remember();
        root.innerHTML = `<div class="pu">${nav('PATCH MODE')}<div class="pu-body">
            <p class="pu-ask">Which fiber?</p>
            ${groups.length ? `<div class="pu-big">${groups.map(({ c, chs }) => {
                const a = doneAt(chs, 'a'), b = doneAt(chs, 'b'), n = chs.length;
                return `<button data-cable="${esc(c.id)}" class="${a === n && b === n ? 'all' : ''}"><b>${esc(c.name || cableTitle(c))}</b>
                    <span>${esc([cableTitle(c), lengthText(c)].filter(Boolean).join(' · '))} · ${n} patch${n === 1 ? '' : 'es'}</span>
                    <div class="ends"><i class="${a === n ? 'ok' : ''}">${esc(locName(c.fromLoc))} ${a}/${n}</i><i class="${b === n ? 'ok' : ''}">${esc(locName(c.toLoc))} ${b}/${n}</i></div></button>`;
            }).join('')}</div>` : '<div class="pu-empty">Nothing to patch yet: connect some devices first.</div>'}
            </div></div>`;
    }

    function drawEnds(g) {
        const { c, chs } = g, n = chs.length;
        const btn = ce => {
            const loc = ce === 'a' ? c.fromLoc : c.toLoc, d = doneAt(chs, ce);
            return `<button data-end="${ce}" class="${d === n ? 'all' : ''}"><b>${esc(locName(loc))} end</b>
                <span>${esc(connectorAt(c, ce) || '')}${connectorAt(c, ce) ? ' · ' : ''}${d} of ${n} patched${d === n ? ' ✓' : ''}</span></button>`;
        };
        root.innerHTML = `<div class="pu">${nav('PATCH MODE', '<button class="pu-crumb" data-pu="fibers">‹ Fibers</button>')}<div class="pu-body">
            <p class="pu-head">${esc([c.name || cableTitle(c), cableTitle(c), lengthText(c)].filter(Boolean).join(' · '))}</p>
            <p class="pu-ask" style="margin-top:14px">Which end are you at?</p>
            <div class="pu-big">${btn('a')}${btn('b')}</div></div></div>`;
    }

    function drawStep(g) {
        const { c, chs } = g, ce = st.end, n = chs.length;
        let at = chs.findIndex(ch => ch.id === st.ch);
        if (at < 0) { at = chs.findIndex(ch => !endPatched(ch, linkEnd(ch, ce))); if (at < 0) at = 0; }
        const ch = chs[at]; st.ch = ch.id; remember();
        const asg = R().assignments[ch.id];
        const le = linkEnd(ch, ce), fe = le === 'a' ? 'b' : 'a';
        const here = locName(ce === 'a' ? c.fromLoc : c.toLoc), there = locName(ce === 'a' ? c.toLoc : c.fromLoc);
        const done = doneAt(chs, ce), mine = endPatched(ch, le), farDone = endPatched(ch, fe);
        const conv = converterText(ch, c, le);
        const [fk, flabel, fph] = le === inputEnd(ch) ? ['patchIn', 'Input signal', 'e.g. Cam 1 ISO'] : ['patchOut', 'Output destination', 'e.g. LED wall SL'];
        const strands = asg.strands.map((s, i) => `<div>${sw(s, c)}${esc(strandName(s, c))}${asg.strands.length > 1 || ch.flow !== 'a2b' ? ` <em>${esc(strandRole(ch, i, le))}</em>` : ''}</div>`).join('');
        root.innerHTML = `<div class="pu">${nav(`PATCH MODE · ${esc(here.toUpperCase())}`,
                '<button class="pu-crumb" data-pu="fibers">‹ Fibers</button><button class="pu-crumb" data-pu="ends">‹ Ends</button>')}
            <div class="pu-bar"><i style="width:${(done / n) * 100}%"></i></div>
            <div class="pu-body">
              <div class="pu-head">${esc(c.name || cableTitle(c))} · at the ${esc(here)} end · ${at + 1} of ${n} · ${done} done</div>
              <div class="pu-name">${esc(ch.name || 'Channel')}${mine ? '<span class="pu-done">✓ PATCHED HERE</span>' : ''}</div>
              <div class="pu-here${mine ? ' ok' : ''}">
                <div class="dev">${esc((le === 'a' ? ch.aName : ch.bName) || '—')}</div>
                <div class="port">${esc((le === 'a' ? ch.aPort : ch.bPort) || ch.name || '')}</div>
                <div class="conn">Fiber end ${esc(connectorAt(c, ce) || '—')}${conv ? ` · converter ${esc(conv)}` : ''} · ${esc(channelTypeOf(ch.type).short)}</div>
                <div class="pu-st">${strands}</div>
                <label>${flabel}<input data-pu-field="${fk}" value="${esc(ch[fk] || '')}" placeholder="${fph}" autocomplete="off" enterkeyhint="done"></label>
              </div>
              <div class="pu-far">Far end, ${esc(there)}: <b>${esc((fe === 'a' ? ch.aName : ch.bName) || '—')}</b> · ${esc((fe === 'a' ? ch.aPort : ch.bPort) || '')}
                ${farDone ? ' · <span class="tick">✓ patched there</span>' : ' · not patched there yet'}</div>
            </div>
            ${opts.hint ? `<div class="pu-hint">${opts.hint}</div>` : ''}
            <div class="pu-foot">
              <button data-pu="back"${at ? '' : ' disabled'}>← Back</button>
              <button data-pu="${mine ? 'unmark' : 'skip'}"${!mine && at >= n - 1 ? ' disabled' : ''}>${mine ? 'Undo ✓' : 'Skip →'}</button>
              <button class="go" data-pu="done">${mine ? (at < n - 1 ? 'Next →' : 'Fibers') : 'Patched ✓'}</button>
            </div></div>`;
        st.at = at; st.n = n;
    }

    function act(k) {
        const g = cablesWith().find(x => x.c.id === st.cable);
        if (k === 'close') return opts.close && opts.close();
        if (k === 'fibers') { st.cable = ''; st.end = ''; st.ch = ''; return draw(); }
        if (k === 'ends') { st.end = ''; st.ch = ''; return draw(); }
        if (!g) return draw();
        const { chs } = g, at = chs.findIndex(ch => ch.id === st.ch), ch = chs[at];
        const go = i => { st.ch = chs[Math.max(0, Math.min(chs.length - 1, i))].id; draw(); };
        if (k === 'back') return go(at - 1);
        if (k === 'skip') return go(at + 1);
        if (!ch) return draw();
        const le = linkEnd(ch, st.end);
        if (k === 'unmark') { opts.save(ch.id, { [patchKey(le)]: false }); return draw(); }
        if (k === 'done') {
            if (!endPatched(ch, le)) { opts.save(ch.id, { [patchKey(le)]: true }); if (navigator.vibrate) navigator.vibrate(30); }
            else if (at >= chs.length - 1) { st.cable = ''; st.end = ''; st.ch = ''; return draw(); }
            if (at < chs.length - 1) st.ch = chs[at + 1].id;
            return draw();
        }
    }

    root.addEventListener('click', e => {
        const b = e.target.closest('[data-pu],[data-cable],[data-end]');
        if (!b || !root.contains(b)) return;
        if (b.dataset.cable) { st.cable = b.dataset.cable; st.end = ''; st.ch = ''; return draw(); }
        if (b.dataset.end) { st.end = b.dataset.end; st.ch = ''; return draw(); }
        act(b.dataset.pu);
    });
    let typing = null;
    root.addEventListener('input', e => {
        const k = e.target.dataset.puField; if (!k) return;
        const id = st.ch, v = e.target.value;
        clearTimeout(typing); typing = setTimeout(() => opts.save(id, { [k]: v }, true), 400);
    });
    root.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.stopPropagation(); return opts.close && opts.close(); }
        if (e.target.tagName === 'INPUT') { if (e.key === 'Enter') e.target.blur(); return; }
        if (!st.cable || !st.end) return;
        if (e.key === 'Enter') { e.preventDefault(); act('done'); }
        if (e.key === 'ArrowRight') { e.preventDefault(); act('skip'); }
        if (e.key === 'ArrowLeft') { e.preventDefault(); act('back'); }
    });
    return { draw, typing: () => root.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' };
}
