// Open EIC tutorial: the real app, running on a made-up show that lives only
// in this page. Nothing is read from or written to the server, and the
// browser's saved settings are left alone. A short guide spotlights each part
// and shows what it does.
const VERSION = document.querySelector('meta[name="eic-version"]')?.content || '';

// ---- the sample show --------------------------------------------------------
// Two fibers, a TAC 12 and a TAC 8, each carrying 2 SDI out, 2 SDI back, a
// duplex network and a BiDi network line.
function sampleShow() {
    const loc = (id, name) => ({ id, name, where: '' });
    const cab = (id, name, strands, to, length) => ({ id, name, kind: 'tac', strands, mode: 'SM', grade: 'OS2', unit: 'ft', length,
        connA: 'ST', connB: '', fromLoc: 'truck', toLoc: to, labels: 'colors', subunits: false, bad: [], notes: '' });
    const channels = [];
    const add = (cableId, tag, dev, n0, patched) => {
        const base = { cableId, assigned: [] };
        const sdi = (i, flow, from, to) => ({ ...base, id: `${tag}-${flow}${i}`, type: 'sdi', strands: 1, flow, name: `SDI ${flow === 'a2b' ? 'TX' : 'RX'} ${i}`,
            aName: 'TRUCK', bName: dev,
            aPort: flow === 'a2b' ? `TX ${n0 + i}` : `RX ${n0 + i}`, bPort: flow === 'a2b' ? `RX ${i}` : `TX ${i}`,
            patchIn: from, patchOut: to });
        const a = sdi(1, 'a2b', 'CAM 1', 'MON 1'), b = sdi(2, 'a2b', 'CAM 2', 'MON 2');
        const c = sdi(1, 'b2a', 'PGM', 'RETURN 1'), d = sdi(2, 'b2a', 'MV', 'RETURN 2');
        if (patched) { a.patchedA = true; a.patchedB = true; b.patchedA = true; c.patchedA = true; }
        channels.push(a, b, c, d,
            { ...base, id: `${tag}-net`, type: 'network', strands: 2, flow: 'duplex', name: 'Network', aName: 'TRUCK', aPort: 'NET SFP', bName: dev, bPort: 'NET SFP' },
            { ...base, id: `${tag}-bidi`, type: 'sfp-bidi', strands: 1, flow: 'bidi', name: 'BiDi network', aName: 'TRUCK', aPort: 'BiDi A', bName: dev, bPort: 'BiDi B', aSide: 'A', bSide: 'B' });
    };
    add('tac12', 'f', 'FOH', 0, true);
    add('tac8', 's', 'STAGE', 2, false);
    return {
        app: 'open-eic', schema: 1, id: 'demo', rev: 1, name: 'Tutorial show', venue: '', date: '',
        locations: [loc('truck', 'Truck'), loc('foh', 'FOH'), loc('stage', 'Stage')],
        cables: [cab('tac12', 'Truck → FOH', 12, 'foh', '300'), cab('tac8', 'Truck → Stage', 8, 'stage', '150')],
        channels, racks: [], runs: [], created: new Date().toISOString(), updated: new Date().toISOString(),
    };
}

// ---- keep it a sandbox --------------------------------------------------------
let store = sampleShow();
const realFetch = window.fetch.bind(window);
const reply = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
window.fetch = async (url, opts = {}) => {
    const u = new URL(typeof url === 'string' ? url : url.url, location.href);
    if (!u.pathname.startsWith('/api/')) return realFetch(url, opts);
    const method = (opts.method || 'GET').toUpperCase();
    if (u.pathname === '/api/info') return reply({ app: 'Open EIC', version: VERSION, port: 0, urls: [], activeId: 'demo', canEdit: true, role: 'admin' });
    if (u.pathname === '/api/projects' && method === 'GET') return reply([{ id: 'demo', name: store.name, updated: store.updated }]);
    if (u.pathname === '/api/projects/demo') {
        if (method === 'PUT') {
            try { store = { ...JSON.parse(opts.body), id: 'demo', rev: store.rev + 1 }; } catch { /* keep the last copy */ }
            return reply({ rev: store.rev });
        }
        return reply(store);
    }
    if (u.pathname === '/api/active' && method === 'GET') return reply(store);
    return reply({ activeId: 'demo', ok: true });
};
window.EventSource = class { constructor() { setTimeout(() => this.onopen && this.onopen(), 0); } close() {} };
try {
    const mem = new Map();
    Object.defineProperty(window, 'localStorage', { configurable: true, value: {
        getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)),
        removeItem: k => mem.delete(k), clear: () => mem.clear() } });
} catch { /* the app falls back to its defaults */ }

await import('/app.js');

// ---- the guide ----------------------------------------------------------------
const $ = s => document.querySelector(s);
const wait = ms => new Promise(r => setTimeout(r, ms));
const clickAt = el => { if (!el) return; const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); };
const closePopups = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
const sheetBtn = i => $(`#side [data-sheet="${i}"]`);
async function typeInto(el, text) {
    if (!el) return;
    el.focus();
    for (let i = 1; i <= text.length; i++) { el.value = text.slice(0, i); el.dispatchEvent(new Event('input', { bubbles: true })); await wait(90); }
    el.dispatchEvent(new Event('change', { bubbles: true }));
}

const steps = [
    { t: 'Welcome', d: 'Open EIC draws your fiber paperwork while you plan. This sample show has two fibers: a TAC 12 and a TAC 8.',
      sel: '#menu-bar', ms: 5000 },
    { t: 'Runs', d: 'Every fiber has a sheet, listed here. Tap one to jump to it. The « button folds this bar away.',
      sel: '#side', ms: 5000, act: async () => { clickAt(sheetBtn(1)); await wait(1300); clickAt(sheetBtn(0)); } },
    { t: 'One sheet per fiber', d: 'Device and port on the left, the strand colours, the cable in the middle, then the far end. Here: 2 SDI out, 2 SDI back, a duplex network and a BiDi network line.',
      sel: '.sheet .dg', ms: 6500, act: () => sheetBtn(0)?.click() },
    { t: 'Add a fiber', d: 'Pick the two locations, the TAC size and connectors. The big buttons are made for a thumb on an iPad.',
      sel: '#btn-add-fiber', ms: 5000 },
    { t: 'Add a signal', d: 'Name the port and what it carries. The strands pick themselves, and the colours follow the usual code.',
      sel: '#btn-add-signal', ms: 5000 },
    { t: 'Tap a strand', d: 'Move it to a free strand, swap it, mark it bad, or put a barrel on it.',
      sel: '.pop', ms: 6000, act: async () => { clickAt($('.sheet .dg-cell.ch[data-side="l"]')); await wait(350); } },
    { t: 'Spares and drag', d: 'Free strands say “+ add”. Drag a channel onto one to move it there, or onto another channel to swap.',
      sel: '.sheet .dg-cell.sp', ms: 5500, optional: true },
    { t: 'Type the signals', d: 'Write what feeds each port, or where it goes, right on the sheet.',
      sel: '.sig-in:placeholder-shown', ms: 5500, act: async () => { await wait(500); await typeInto($('.sheet .sig-in:placeholder-shown'), 'CORE SW 1'); } },
    { t: 'The fiber menu', d: 'Tap a fiber’s bubble: edit it, renumber it, or in the red box Unpatch all or Clear all connections. You hold the button to confirm, and it can always be undone.',
      sel: '.pop', ms: 7500, act: async () => { clickAt($('.sheet .pill')); await wait(350); } },
    { t: 'Patch mode', d: 'Walks every patch one at a time and ticks it off. Each end is checked off on its own, so two people can patch at once, even from a phone.',
      sel: '#btn-patch', ms: 5500 },
    { t: 'Print it', d: 'Print / PDF gives one sheet per page, ready to tape up.',
      sel: '#btn-print', ms: 4500 },
];

const spot = Object.assign(document.createElement('div'), { id: 'tut-spot' });
const card = Object.assign(document.createElement('div'), { id: 'tut-card' });
document.body.append(spot, card);
const badge = Object.assign(document.createElement('div'), { className: 'tut-badge', textContent: 'TUTORIAL · SAMPLE SHOW · NOTHING HERE IS SAVED' });
$('#menu-bar h1')?.after(badge);

let at = -1, playing = true, started = 0, raf = 0, run = 0;
const targetFor = s => { for (const sel of String(s.sel).split('|')) { const el = $(sel); if (el && el.getBoundingClientRect().width) return el; } return null; };

function place(el) {
    if (!el) { spot.style.display = 'none'; card.style.left = `${(innerWidth - card.offsetWidth) / 2}px`; card.style.top = `${innerHeight - card.offsetHeight - 24}px`; return; }
    const r = el.getBoundingClientRect(), pad = 6;
    Object.assign(spot.style, { display: 'block', left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    const w = card.offsetWidth, h = card.offsetHeight, g = 18;
    const spots = [[r.right + g, r.top], [r.left - w - g, r.top], [r.left, r.bottom + g], [r.left, r.top - h - g]];
    let pos = spots.find(([x, y]) => x >= 8 && y >= 8 && x + w <= innerWidth - 8 && y + h <= innerHeight - 8);
    if (!pos) pos = [innerWidth - w - 24, innerHeight - h - 24];
    card.style.left = `${Math.max(8, Math.min(pos[0], innerWidth - w - 8))}px`;
    card.style.top = `${Math.max(8, Math.min(pos[1], innerHeight - h - 8))}px`;
}

async function show(i) {
    const mine = ++run;
    closePopups();
    at = Math.max(0, Math.min(i, steps.length));
    cancelAnimationFrame(raf);
    if (at >= steps.length) return finish();
    const s = steps[at];
    card.style.display = 'block';
    card.innerHTML = `<div class="tc-step">STEP ${at + 1} OF ${steps.length}</div><h3></h3><p></p>
        <div class="tc-bar"><i></i></div>
        <div class="tc-row"><button type="button" data-b="back"${at ? '' : ' disabled'}>◀ Back</button>
        <button type="button" data-b="play">${playing ? '❚❚ Pause' : '▶ Play'}</button>
        <button type="button" class="tc-go" data-b="next">Next ▶</button><span class="tc-sp"></span>
        <a class="tc-skip" href="/">Skip</a></div>`;
    card.querySelector('h3').textContent = s.t;
    card.querySelector('p').textContent = s.d;
    if (s.act) { try { await s.act(); } catch { /* the narration still reads fine */ } }
    if (mine !== run) return;
    await wait(80);
    place(targetFor(s));
    started = performance.now();
    const bar = card.querySelector('.tc-bar i');
    let paused = 0, pausedAt = 0;
    const tick = now => {
        if (mine !== run) return;
        if (!playing) { pausedAt = pausedAt || now; raf = requestAnimationFrame(tick); return; }
        if (pausedAt) { paused += now - pausedAt; pausedAt = 0; }
        const f = Math.min(1, (now - started - paused) / s.ms);
        bar.style.width = `${f * 100}%`;
        if (f >= 1) return show(at + 1);
        raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
}

function finish() {
    closePopups();
    spot.style.display = 'none';
    card.style.display = 'block';
    card.innerHTML = `<div class="tc-step">THAT'S THE TOUR</div><h3>Now it's yours</h3>
        <p>Go ahead and click around. This is a sample show, so nothing you change here is saved.</p>
        <div class="tc-row"><button type="button" data-b="again">↺ Replay</button><span class="tc-sp"></span>
        <a class="tc-btn tc-go" href="/">Open Open EIC</a></div>`;
    place(null);
}

card.addEventListener('click', e => {
    const b = e.target.closest('[data-b]');
    if (!b) return;
    if (b.dataset.b === 'next') show(at + 1);
    else if (b.dataset.b === 'back') show(at - 1);
    else if (b.dataset.b === 'play') { playing = !playing; b.textContent = playing ? '❚❚ Pause' : '▶ Play'; }
    else if (b.dataset.b === 'again') location.reload();
});
card.addEventListener('mousedown', e => e.stopPropagation());
addEventListener('resize', () => { if (at >= 0 && at < steps.length) place(targetFor(steps[at])); });

// start once the sample show has drawn
for (let n = 0; n < 60 && !$('.sheet .dg'); n++) await wait(100);
await wait(300);
show(0);
