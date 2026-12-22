// Open EIC tutorial: the real app, running on a made-up show that lives only
// in this page. Nothing is read from or written to the server, and the
// browser's saved settings are left alone. A short guide spotlights each part
// and shows what it does.
const VERSION = document.querySelector('meta[name="eic-version"]')?.content || '';

// ---- phones: a 16:10 computer screen, scaled to fit --------------------------
// The film is laid out for a desktop. On a small screen it runs inside a
// 1600 x 1000 window of its own, shrunk to fit and re-fitted when the phone
// is turned.
const SCREEN_W = 1600, SCREEN_H = 1000;
if (window.top === window.self && (innerWidth < 1100 || innerHeight < 640)) {
    document.body.innerHTML = '';
    document.body.className = 'tut-stage';
    const frame = Object.assign(document.createElement('iframe'), { src: '/tutorial?frame=1', title: 'Open EIC tutorial' });
    frame.width = SCREEN_W; frame.height = SCREEN_H;
    document.body.append(frame);
    const fit = () => {
        const w = window.visualViewport?.width || innerWidth, h = window.visualViewport?.height || innerHeight;
        const k = Math.min(w / SCREEN_W, h / SCREEN_H);
        frame.style.transform = `scale(${k})`;
        frame.style.left = `${(w - SCREEN_W * k) / 2}px`;
        frame.style.top = `${(h - SCREEN_H * k) / 2}px`;
    };
    fit();
    addEventListener('resize', fit);
    addEventListener('orientationchange', () => setTimeout(fit, 150));
    window.visualViewport?.addEventListener('resize', fit);
    await new Promise(() => {}); // nothing else runs in the outer page
}

// ---- the starting point: an empty show --------------------------------------
import { emptyProject } from '/shared.js';
const startShow = () => ({ ...emptyProject('Sample show'), id: 'demo', rev: 1 });

// ---- keep it a sandbox --------------------------------------------------------
let store = startShow();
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

// the film walks through the paperwork, so it starts there, not on the node graph
window.EIC_START_TAB = 'diagram';
await import('/app.js');

// ---- the film -------------------------------------------------------------------
// A fake cursor drives the real app, building a show from nothing. It plays
// by itself and the page ignores the viewer's mouse and keyboard, so it works
// like a video. The last frame links to the login page.
const $ = s => document.querySelector(s);
const BASE = 0.8;
let speed = BASE;
const sleep = ms => new Promise(r => setTimeout(r, ms / speed));
const nextFrame = () => new Promise(r => requestAnimationFrame(r));

// the viewer's own input does nothing (the film's is synthetic, so not trusted)
let ended = false;
const allowed = e => (ended && /^(wheel|touchstart|touchend)$/.test(e.type)) || !!(e.target.closest && e.target.closest('#tut-continue, #tut-again, #tut-skip'));
for (const ev of ['keydown', 'keyup', 'keypress', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart', 'touchend', 'wheel', 'contextmenu', 'dragstart', 'pointerdown', 'input', 'change', 'focusin']) {
    window.addEventListener(ev, e => { if (e.isTrusted && !allowed(e)) { e.stopPropagation(); e.preventDefault(); } }, true);
}
document.addEventListener('visibilitychange', () => {});

const block = Object.assign(document.createElement('div'), { id: 'tut-block' });
const cursor = Object.assign(document.createElement('div'), { id: 'tut-cursor', innerHTML:
    '<svg width="30" height="36" viewBox="0 0 30 36"><path d="M3 2 L3 28 L10 22 L15 33 L20 31 L15 20 L25 20 Z" fill="#fff" stroke="#111" stroke-width="2" stroke-linejoin="round"/></svg>' });
const cap = Object.assign(document.createElement('div'), { id: 'tut-cap' });
const bar = Object.assign(document.createElement('div'), { id: 'tut-prog', innerHTML: '<i></i>' });
const skip = Object.assign(document.createElement('a'), { id: 'tut-skip', href: '/login', target: '_top', textContent: 'Skip to log in →' });
document.body.append(block, cap, cursor, bar, skip);
$('#menu-bar h1')?.after(Object.assign(document.createElement('div'), { className: 'tut-badge', textContent: 'TUTORIAL · SAMPLE SHOW · NOTHING HERE IS SAVED' }));

const caption = (n, text) => { cap.innerHTML = n ? `<b>${n}</b><span></span>` : '<span></span>'; cap.querySelector('span').textContent = text; cap.classList.add('on'); };
const noCaption = () => cap.classList.remove('on');
let cx = innerWidth * .6, cy = innerHeight * .6;
const place = (x, y) => { cx = x; cy = y; cursor.style.transform = `translate(${x}px,${y}px)`; };
place(cx, cy);

async function find(sel, text) {
    for (let n = 0; n < 40; n++) {
        const list = [...document.querySelectorAll(sel)].filter(e => e.getBoundingClientRect().width);
        const el = text ? list.find(e => e.textContent.trim().toLowerCase().includes(text.toLowerCase())) : list[0];
        if (el) return el;
        await sleep(100);
    }
    throw new Error(`not found: ${sel} ${text || ''}`);
}
async function moveTo(el, fx = .5, fy = .5) {
    el.scrollIntoView?.({ block: 'nearest' });
    const r = el.getBoundingClientRect();
    const x = r.left + r.width * fx, y = r.top + r.height * fy;
    const d = Math.hypot(x - cx, y - cy);
    cursor.style.transitionDuration = `${Math.min(900, 250 + d * .7) / speed}ms`;
    place(x, y);
    await sleep(Math.min(900, 250 + d * .7) + 60);
}
async function tap(sel, text) {
    const el = typeof sel === 'string' ? await find(sel, text) : sel;
    await moveTo(el);
    cursor.classList.add('press'); await sleep(140);
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy }));
    cursor.classList.remove('press');
    await sleep(320);
}
async function typeIn(sel, text) {
    const el = await find(sel);
    await moveTo(el, .3);
    el.click(); el.focus();
    for (let i = 1; i <= text.length; i++) { el.value = text.slice(0, i); el.dispatchEvent(new Event('input', { bubbles: true })); await sleep(75); }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(200);
}
const hover = async (sel, text, ms = 1500) => { await moveTo(await find(sel, text)); await sleep(ms); };
const closePopups = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
let phase = 0;
const PHASES = 9;
const next = () => { bar.firstChild.style.width = `${(++phase / PHASES) * 100}%`; };

// one signal form: pick the kind, how many, the signals typed at each end
async function signal(kind, count, a, b, toStage) {
    await tap('#btn-add-signal');
    if (toStage) await tap('#qk-route .qk-side.to .qk-btn.loc', 'Stage Left');
    await tap(`[data-kind="${kind}"]`);
    for (let i = 1; i < count; i++) await tap('.qk-count [data-n="1"]');
    if (a) await typeIn('input[name=aSig]', a);
    if (b) await typeIn('input[name=bSig]', b);
    await tap('#modal-ok');
}

async function film() {
    // title
    caption('', 'Build a fiber show in one minute');
    await sleep(2600);
    next();

    caption('1', 'Add the places your fiber runs between');
    await tap('#btn-locations');
    for (const n of ['Truck', 'FOH', 'Stage Left']) await tap('[data-common]', n);
    await tap('#modal-ok');
    next();

    caption('2', 'Add the fibers: a TAC 12 to FOH…');
    await tap('#btn-add-fiber');
    await tap('[data-n="12"]');
    await typeIn('input[name=length]', '300');
    await tap('#modal-ok');
    await sleep(500);
    caption('2', '…and a TAC 8 to Stage Left');
    await tap('#btn-add-fiber');
    await tap('#fq-route .qk-side.to .qk-btn.loc', 'Stage Left');
    await tap('[data-n="8"]');
    await typeIn('input[name=length]', '150');
    await tap('#modal-ok');
    next();

    caption('3', 'Add signals: two SDI going out…');
    await signal('sdi-tx', 2, 'SW DA 21', 'H9 in');
    next();
    caption('3', '…two SDI coming back…');
    await signal('sdi-rx', 2, 'SW IN 23', 'Guest in 23');
    caption('3', '…a duplex network…');
    await signal('net-duplex', 1);
    caption('3', '…and a BiDi network line.');
    await signal('net', 1);
    next();

    caption('4', 'Same again for the TAC 8, faster');
    speed = 1.9;
    await signal('sdi-tx', 2, 'SW DA 23', 'Guest in 23', true);
    await signal('sdi-rx', 2, 'Guest in 25', 'SW in 25', true);
    await signal('net-duplex', 1, '', '', true);
    await signal('net', 1, '', '', true);
    speed = BASE;
    next();

    caption('5', 'The paperwork draws itself: ports, strand colours, cable');
    place(innerWidth * .55, innerHeight * .5);
    await sleep(1200);
    $('#view').scrollTo({ top: 0, behavior: 'smooth' });
    await sleep(2800);
    next();

    caption('6', 'Tap a fiber for its menu: edit, renumber, unpatch or clear');
    await tap('.sheet .pill');
    await sleep(2800);
    closePopups();
    await sleep(300);
    next();

    caption('7', 'Patch mode walks every patch, one at a time');
    await hover('#btn-patch', '', 2300);
    caption('7', 'Print one sheet per page, ready to hang');
    await hover('#btn-print', '', 2000);
    next();

    // last frame: the finished sheet stays up to scroll through, and a
    // button at the top centre goes on to the login page
    closePopups();
    noCaption();
    cursor.style.opacity = '0';
    skip.style.display = 'none';
    $('#view').scrollTo({ top: 0, behavior: 'smooth' });
    await sleep(900);
    ended = true;
    block.remove();
    document.body.classList.add('tut-ended');
    const go = Object.assign(document.createElement('a'), { id: 'tut-continue', href: '/login', target: '_top', textContent: 'Click to continue' });
    const again = Object.assign(document.createElement('a'), { id: 'tut-again', href: '/tutorial', target: '_top', textContent: '↺ Watch again' });
    document.body.append(go, again);
    bar.firstChild.style.width = '100%';
    setTimeout(() => bar.remove(), 1200);
}

for (let n = 0; n < 60 && !$('#btn-locations'); n++) await sleep(100);
await sleep(600);
film().catch(err => { console.error(err); skip.textContent = 'Log in →'; });
