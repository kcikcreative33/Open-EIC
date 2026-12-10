// Open EIC - devices, runs and the fiber that is added for them.
//
// The workflow: add locations, place devices at a location (a device is one
// channel of something, or a fiber group of many ports), connect them with runs
// (a whole fiber group to its twin, or a single add-on run either way), and the
// fiber between each pair of locations is added for you: sized to the
// strands the runs need, its ends the connector most of the ports use (ST,
// LC...), every strand numbered. Each run becomes an ordinary channel, so
// the diagram, strand map, print and phone view draw it as before.
import { channelTypeOf, connectorAt, kindOf } from './shared.js';

// How a port runs, seen from the device it is on.
export const PORT_DIRS = {
    tx: { label: 'TX (sends out of this device)', short: 'TX', strands: 1 },
    rx: { label: 'RX (comes into this device)', short: 'RX', strands: 1 },
    bidi: { label: 'BiDi (both ways on one strand)', short: 'BiDi', strands: 1 },
    duplex: { label: 'Duplex pair (TX + RX)', short: 'Duplex', strands: 2 },
};

// 'Rack' stays the stored value so saved libraries keep working; it shows as Fiber group.
export const categoryLabel = c => (c === 'Rack' ? 'Fiber group' : c);
export const CATEGORIES = ['Rack', 'Video', 'Network', 'Audio', 'Camera', 'Intercom', 'LED', 'Other'];

// Label colours a port can wear on the fiber group (Network A blue, B purple...).
export const PORT_COLORS = {
    '': 'None', blue: 'Blue', purple: 'Purple', red: 'Red', green: 'Green',
    yellow: 'Yellow', orange: 'Orange', white: 'White', black: 'Black', gray: 'Gray',
};
export const PORT_COLOR_HEX = {
    blue: '#1F5FA8', purple: '#7A3F9E', red: '#B82535', green: '#1A9A48', yellow: '#EDD31C',
    orange: '#F28020', white: '#F5F5F5', black: '#1A1A1A', gray: '#8A8A8A',
};

let seq = 0;
export const newId = p => `${p}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export const portStrands = p => (p.dir === 'duplex' ? 2 : 1);
export const deviceStrands = d => (d.ports || []).reduce((n, p) => n + portStrands(p), 0);

// ---- Built-in library ------------------------------------------------------
// Ids are fixed so a library saved on disk picks up new built-ins later.
const P = (id, name, type, dir, connector, extra = {}) => ({
    id, name, type, dir, strands: PORT_DIRS[dir].strands, connector, equip: '', side: '', color: '', note: '', ...extra,
});
const nums = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
const dev = (id, name, manufacturer, model, category, kind, ports, extra = {}) => ({
    id, name, manufacturer, model, category, kind, mode: 'SM', notes: '', builtin: true, rev: 9,
    ports: ports.map(p => { tidyPort(p); return p; }), ...extra,
});

const SESCOM = 'Sescom SES-X-FA2LXBT01, 2+2 XLR';

export function builtinLibrary() {
    const sdi = (conn, rate) => [
        dev(`gen-sdi-tx-${conn.toLowerCase()}`, `SDI fiber TX (${conn})`, 'Generic', `SDI to fiber transmitter, ${conn}`, 'Video', 'single',
            [P('p1', 'SDI TX', 'sdi', 'tx', conn, { note: rate })]),
        dev(`gen-sdi-rx-${conn.toLowerCase()}`, `SDI fiber RX (${conn})`, 'Generic', `Fiber to SDI receiver, ${conn}`, 'Video', 'single',
            [P('p1', 'SDI RX', 'sdi', 'rx', conn, { note: rate })]),
        dev(`gen-sdi-tr-${conn.toLowerCase()}`, `SDI fiber transceiver (${conn})`, 'Generic', `SDI fiber transceiver, ${conn}`, 'Video', 'single',
            [P('p1', 'SDI TRX', 'sdi-trx', 'duplex', conn === 'LC' ? 'LC duplex' : conn, { note: rate })]),
    ];
    const aja = (model, name, dir, n, conn, rate) => dev(`aja-${model.toLowerCase()}`, `AJA ${model}`, 'AJA', model, 'Video', n > 1 ? 'rack' : 'single',
        n > 1 ? nums(n, i => P(`p${i}`, `SDI ${dir === 'tx' ? 'TX' : 'RX'} ${i}`, 'sdi', dir, conn, { note: rate }))
            : [P('p1', `SDI ${dir === 'tx' ? 'TX' : dir === 'rx' ? 'RX' : 'TRX'}`, dir === 'duplex' ? 'sdi-trx' : 'sdi', dir, conn, { note: rate })],
        { notes: name });
    return [
        // house:begin (left out of the public release)
        // As the panel reads: TX 1, RX 1 ... RX 4, Audio A/B, Network A/B on
        // ST, then the three MultiDyne HUT-CP U2 camera units below.
        dev('cv-shed', 'CV Shed', 'Control Video', 'Camera shed', 'Rack', 'rack', [
            ...nums(4, n => [P(`tx${n}`, `TX ${n}`, 'sdi-12g', 'tx', 'ST'), P(`rx${n}`, `RX ${n}`, 'sdi-12g', 'rx', 'ST')]).flat(),
            P('auda', 'Audio A', 'audio', 'bidi', 'ST', { side: 'A', note: SESCOM }),
            P('audb', 'Audio B', 'audio', 'bidi', 'ST', { side: 'B', note: SESCOM }),
            P('neta', 'Network A', 'sfp-bidi', 'bidi', 'ST', { equip: 'LC', side: 'A', color: 'blue', note: 'BiDi SFP' }),
            P('netb', 'Network B', 'sfp-bidi', 'bidi', 'ST', { equip: 'LC', side: 'B', color: 'purple', note: 'BiDi SFP' }),
            ...nums(3, n => P(`hut${n}`, `HUT ${n}`, 'camera', 'duplex', 'ST', { note: 'MultiDyne HUT-CP U2, fiber A + B' })),
        ], { notes: 'Fiber panel all ST. Put one at each end, or one at the truck: its A ends meet the B ends of the other. '
            + 'Copper on the front, not on the fiber: SDI IN/OUT 1–4 (BNC), Audio IN/OUT 1–4 (XLR), Network PoE ×7 + Network (etherCON) on a TP-Link Omada 8-port PoE switch.' }),
        // house:end
        dev('multidyne-hut', 'MultiDyne HUT-CP U2', 'MultiDyne', 'HUT-CP U2 camera unit', 'Camera', 'single',
            [P('p1', 'HUT', 'camera', 'duplex', 'ST', { note: 'Fiber A + B' })]),
        // SDI boxes: eight each way on ST, no camera units.
        ...[['12G', 'sdi-12g'], ['3G', 'sdi-3g']].map(([g, type]) => dev(`sdi-box-${g.toLowerCase()}`, `SDI Box ${g}`, 'Control Video', `SDI box, 8 × ${g}-SDI each way`, 'Rack', 'rack',
            nums(8, n => [P(`tx${n}`, `TX ${n}`, type, 'tx', 'ST'), P(`rx${n}`, `RX ${n}`, type, 'rx', 'ST')]).flat(),
            { notes: `8 × ${g}-SDI TX and 8 × RX on ST. No HUTs.` })),
        ...sdi('ST', '3G/12G-SDI'),
        ...sdi('LC', '3G/12G-SDI'),
        aja('FiDO-T-ST', '1-channel 3G-SDI to single-mode ST fiber transmitter', 'tx', 1, 'ST', '3G-SDI'),
        aja('FiDO-R-ST', '1-channel single-mode ST fiber to 3G-SDI receiver', 'rx', 1, 'ST', '3G-SDI'),
        aja('FiDO-4T-ST', '4-channel 3G-SDI to single-mode ST fiber transmitter', 'tx', 4, 'ST', '3G-SDI'),
        aja('FiDO-4R-ST', '4-channel single-mode ST fiber to 3G-SDI receiver', 'rx', 4, 'ST', '3G-SDI'),
        aja('FiDO-T', '1-channel 3G-SDI to single-mode LC fiber transmitter', 'tx', 1, 'LC', '3G-SDI'),
        aja('FiDO-R', '1-channel single-mode LC fiber to 3G-SDI receiver', 'rx', 1, 'LC', '3G-SDI'),
        aja('FiDO-TR', '3G-SDI single-mode LC fiber transceiver', 'duplex', 1, 'LC duplex', '3G-SDI'),
        aja('FiDO-T-12G', '12G-SDI to single-mode LC fiber transmitter', 'tx', 1, 'LC', '12G-SDI'),
        aja('FiDO-R-12G', 'Single-mode LC fiber to 12G-SDI receiver', 'rx', 1, 'LC', '12G-SDI'),
        // NovaStar LED: each 10G OPT port holds a BiDi SFP (LC, one strand).
        // The processors take the purple B end, the CVTs the blue A end, and a
        // CVT turns one OPT back into the Ethernet ports the LED panels take.
        // The H5/H9 carry H_16xRJ45+2xfiber sending cards: 2 OPT a card.
        ...[['h5', 'H5', 3], ['h9', 'H9', 5]].map(([id, m, cards]) => dev(`novastar-${id}`, `NovaStar ${m}`, 'NovaStar', `${m} video wall splicer`, 'LED', 'rack',
            nums(cards, c => nums(2, o => P(`c${c}o${o}`, `Card ${c} OPT ${o}`, 'led', 'bidi', 'LC',
                { equip: 'LC', side: 'B', color: 'purple', note: `Card ${c}, BiDi SFP B end` }))).flat(),
            { notes: `Set up with ${cards} H_16xRJ45+2xfiber sending cards, 2 OPT each (the 16 RJ45 are copper). Each OPT holds a BiDi SFP, purple B end, one strand to a CVT's blue A end. Delete the OPT ports of cards that aren't fitted.` })),
        ...[['cvt4k-s', 'CVT4K-S', [['OPT 1', 'Ethernet 1–8'], ['OPT 2', 'Ethernet 9–16'], ['OPT 3', 'Backup of OPT 1'], ['OPT 4', 'Backup of OPT 2']], '16 Ethernet (Neutrik)'],
            ['cvt10-s', 'CVT10-S', [['OPT 1', 'Ethernet 1–10'], ['OPT 2', 'Backup of OPT 1']], '10 Gigabit Ethernet']].map(([id, m, opts, eth]) =>
            dev(`novastar-${id}`, `NovaStar ${m}`, 'NovaStar', `${m} fiber converter`, 'LED', 'rack',
                opts.map(([name, note], i) => P(`o${i + 1}`, name, 'led', 'bidi', 'LC', { equip: 'LC', side: 'A', color: 'blue', note: `${note} · BiDi SFP A end` })),
                { notes: `${eth} to the panels. Each OPT holds a BiDi SFP, blue A end, one strand to an H5/H9's purple B end. Backup OPTs start unticked when you connect.` })),
        dev('bmd-mc-optical-12g', 'Blackmagic Mini Converter Optical Fiber 12G', 'Blackmagic Design', 'Mini Converter Optical Fiber 12G', 'Video', 'single', [
            P('tx', 'Fiber TX', 'sdi-12g', 'tx', 'LC', { note: 'SDI in, out on fiber' }),
            P('rx', 'Fiber RX', 'sdi-12g', 'rx', 'LC', { note: 'In from fiber, SDI out' }),
        ], { notes: 'One 12G-SDI each way on a duplex LC SFP. TX and RX are their own strands, so they can go to different places.' }),
        dev('bidi-sfp', 'BiDi SFP (A end)', 'Generic', 'BiDi SFP, single strand, A end', 'Network', 'single', [P('p1', 'SFP', 'sfp-bidi', 'bidi', 'LC', { side: 'A' })],
            { notes: 'BiDi optics come in pairs: an A end meets a B end.' }),
        dev('bidi-sfp-b', 'BiDi SFP (B end)', 'Generic', 'BiDi SFP, single strand, B end', 'Network', 'single', [P('p1', 'SFP', 'sfp-bidi', 'bidi', 'LC', { side: 'B' })],
            { notes: 'BiDi optics come in pairs: an A end meets a B end.' }),
        ...['A', 'B'].map(s => dev(`sescom-fa2lxbt01-${s.toLowerCase()}`, `Sescom audio over fiber (${s} end)`, 'Sescom', `SES-X-FA2LXBT01, ${s} end`, 'Audio', 'single',
            [P('p1', 'Audio', 'audio', 'bidi', 'ST', { side: s, note: '2+2 balanced XLR, line level' })],
            { notes: '2 channels each way over one strand. Sold as a pair: the A end meets the B end.' })),
        dev('duplex-sfp', 'Duplex SFP', 'Generic', 'SFP / SFP+ duplex', 'Network', 'single', [P('p1', 'SFP', 'sfp', 'duplex', 'LC duplex')]),
    ];
}

// ---- Names -------------------------------------------------------------------
// The name a port has at the other end: TX there is RX here, and back.
export function mirrorName(name) {
    return String(name || '').replace(/\b(TX|RX|Tx|Rx|tx|rx)\b/g, m => (
        { TX: 'RX', RX: 'TX', Tx: 'Rx', Rx: 'Tx', tx: 'rx', rx: 'tx' }[m]));
}

// BiDi optics and converters come in pairs, an A end and a B end (they send
// on different colours of light), and an A end must meet a B end.
export const otherSide = s => (s === 'A' ? 'B' : s === 'B' ? 'A' : '');
// The A or B a port's name carries ("Network B 1", "AUDIO A"): the last
// A or B standing on its own.
export function nameSide(name) {
    const m = String(name || '').match(/\b([AB])\b(?!.*\b[AB]\b)/);
    return m ? m[1] : '';
}
// The end a BiDi port is: set on the port, or read from its name ("Network A").
export function sideOf(p) {
    if (!p || p.dir !== 'bidi') return '';
    if (p.side === 'A' || p.side === 'B') return p.side;
    return nameSide(p.name);
}

// Puts a port right from what it carries: a signal that only runs BiDi on
// one strand (a BiDi SFP, audio over fiber) is BiDi, its A or B end read
// from its name when not set, and a BiDi SFP behind a panel that isn't LC
// is LC behind it. Returns true when it changed anything.
export function tidyPort(p) {
    const before = JSON.stringify(p);
    // "12G-SDI" or "3G-SDI" in the note of a plain SDI port is its rate
    if (p.type === 'sdi') {
        const n = String(p.note || ''), g12 = /\b12G\b/i.test(n), g3 = /\b3G\b/i.test(n);
        if (g12 !== g3) p.type = g12 ? 'sdi-12g' : 'sdi-3g';
    }
    const t = channelTypeOf(p.type);
    if (t.flow === 'bidi' && t.strands === 1) p.dir = 'bidi';
    if (p.dir === 'bidi') {
        if (p.side !== 'A' && p.side !== 'B') p.side = nameSide(p.name);
        if (p.type === 'sfp-bidi' && !p.equip && p.connector && p.connector !== 'LC') p.equip = 'LC';
    }
    p.strands = portStrands(p);
    return JSON.stringify(p) !== before;
}
// Every port of a device or a placed device; true when any changed.
export const tidyPorts = d => (d.ports || []).map(tidyPort).some(Boolean);
// The name the far end of a port has: TX there is RX here, an A end meets a B end.
export function farName(p) {
    const n = mirrorName(p.name);
    const s = sideOf(p);
    return s ? n.replace(new RegExp(`\\b${s}\\b(?!.*\\b${s}\\b)`), otherSide(s)) : n;
}

// SDI at a known rate. A run is only as fast as its slower end: 3G-SDI if
// either end is 3G, 12G-SDI only when both ends are 12G, plain SDI when an
// end is not known.
const SDI_RATE = { 'sdi-3g': 3, 'sdi-12g': 12 };
const isSdi = type => type === 'sdi' || type in SDI_RATE;
export function runType(a, b) {
    if (!a || !isSdi(a.type)) return a ? a.type : 'other';
    const ra = SDI_RATE[a.type], rb = b ? SDI_RATE[b.type] : undefined;
    if (ra === 3 || rb === 3) return 'sdi-3g';
    if (ra === 12 && rb === 12) return 'sdi-12g';
    return 'sdi';
}
const sigTag = type => (type in SDI_RATE ? channelTypeOf(type).short : '');

// "Network A (BiDi A · LC → ST)", "TX 1 (3G-SDI)": which end of a BiDi pair
// it is, the SDI rate, and what the gear plugs in with when the panel
// converts it.
export function portLabel(p, side = sideOf(p), type = p.type) {
    const bits = [side && `BiDi ${side}`, sigTag(type), p.equip && p.equip !== p.connector && `${p.equip} → ${p.connector}`].filter(Boolean);
    return bits.length ? `${p.name} (${bits.join(' · ')})` : p.name;
}

// Two ports can meet on a run when one sends what the other takes, and a
// BiDi A end meets a B end.
export function compatible(a, b) {
    const pair = { tx: 'rx', rx: 'tx', bidi: 'bidi', duplex: 'duplex' };
    if (pair[a.dir] !== b.dir) return false;
    const sa = sideOf(a), sb = sideOf(b);
    return !(sa && sb && sa === sb);
}

// The A/B end of each side of a BiDi run: as set, else opposite the other
// end, else A at the device the run starts from.
export function runSides(portA, portB) {
    if (!portA || portA.dir !== 'bidi') return ['', ''];
    let a = sideOf(portA), b = portB ? sideOf(portB) : '';
    if (!a && !b) a = 'A';
    return [a || otherSide(b), b || otherSide(a)];
}

// A device placed in a show: a copy of its ports (so the show opens anywhere)
// at one location.
export function placeDevice(device, { name, locId }) {
    return {
        id: newId('r'), deviceId: device.id, deviceName: device.name,
        model: [device.manufacturer, device.model].filter(Boolean).join(' '),
        kind: device.kind, mode: device.mode || 'SM',
        name: name || device.name, locId: locId || '',
        ports: (device.ports || []).map(p => { const q = { ...p }; tidyPort(q); return q; }),
    };
}

// Ports of a device already on a run.
export function usedPorts(project) {
    const used = new Set();
    for (const r of project.runs || []) {
        used.add(`${r.a.rackId}:${r.a.portId}`);
        if (r.b.rackId) used.add(`${r.b.rackId}:${r.b.portId}`);
    }
    return used;
}

// Pair every free port of A with the free port of B that has its far name
// (SDI TX 1 -> SDI RX 1, Network A -> Network B); failing that, one with the
// same name, then the next free compatible port of the same signal, then any
// compatible port, in panel order.
export function matchPorts(project, rackA, rackB) {
    const used = usedPorts(project);
    const freeB = (rackB ? rackB.ports : []).filter(p => !used.has(`${rackB.id}:${p.id}`));
    const taken = new Set();
    const out = [];
    for (const p of rackA.ports) {
        if (used.has(`${rackA.id}:${p.id}`)) continue;
        if (!rackB) { out.push({ a: p, b: null }); continue; }
        const want = farName(p).toLowerCase();
        const ok = x => !taken.has(x.id) && compatible(p, x);
        let q = freeB.find(x => ok(x) && x.name.toLowerCase() === want);
        if (!q) q = freeB.find(x => ok(x) && x.name.toLowerCase() === p.name.toLowerCase());
        if (!q) q = freeB.find(x => ok(x) && x.type === p.type);
        if (!q) q = freeB.find(x => ok(x) && isSdi(x.type) && isSdi(p.type));
        if (!q) q = freeB.find(ok);
        if (q) taken.add(q.id);
        out.push({ a: p, b: q || null });
    }
    return out;
}

// Connecting two devices starts with one link of each A/B pair: Network A
// or B, Audio A or B, not both. The other end of a pair is added by hand.
export function firstOfPairs(rows) {
    const seen = new Set();
    for (const r of rows) {
        if (/^backup\b/i.test(r.a.note || '') || /^backup\b/i.test(r.b?.note || '')) { r.on = false; continue; }
        const side = sideOf(r.a);
        if (!side || !r.on) continue;
        const key = `${r.a.type}|${r.a.name.replace(/\b[AB]\b/g, '').replace(/\s+/g, ' ').trim().toLowerCase()}`;
        if (seen.has(key)) r.on = false; else seen.add(key);
    }
    return rows;
}

export function makeRun(rackA, portA, far) {
    return {
        id: newId('u'),
        a: { rackId: rackA.id, portId: portA.id },
        b: far.rack ? { rackId: far.rack.id, portId: far.port.id, locId: far.rack.locId, name: '' }
            : { rackId: '', portId: '', locId: far.locId, name: far.name || '' },
    };
}

// ---- Fiber -------------------------------------------------------------------
const pairKey = (x, y) => [x, y].sort().join('|');
const cableKey = c => pairKey(c.fromLoc, c.toLoc);
const GROUP = { tx: 0, rx: 1, bidi: 2, duplex: 3 };
const MAX_AUTO = 144;

// A run with its ends looked up; null when an end is gone.
export function runEnds(project, run) {
    const racks = project.racks || [];
    const rackA = racks.find(r => r.id === run.a.rackId);
    const portA = rackA && rackA.ports.find(p => p.id === run.a.portId);
    if (!rackA || !portA) return null;
    const rackB = run.b.rackId ? racks.find(r => r.id === run.b.rackId) : null;
    const portB = rackB ? rackB.ports.find(p => p.id === run.b.portId) : null;
    if (run.b.rackId && (!rackB || !portB)) return null;
    const locA = rackA.locId, locB = rackB ? rackB.locId : run.b.locId;
    if (!locA || !locB || locA === locB) return null;
    return { run, rackA, portA, rackB, portB, locA, locB, farName: rackB ? rackB.name : run.b.name };
}

// The connector most of the strands at one end of a fiber plug into.
function commonConnector(list) {
    const tally = new Map();
    list.forEach(([conn, n]) => { if (conn) tally.set(conn, (tally.get(conn) || 0) + n); });
    let best = '', most = 0;
    for (const [k, v] of tally) if (v > most) { best = k; most = v; }
    return best;
}
// "LC duplex" and "LC" are the same connector on a fan-out end.
const sameConn = (x, y) => String(x || '').replace(/ duplex$/, '') === String(y || '').replace(/ duplex$/, '');

// Brings the fiber in line with the runs. For each pair of locations the
// runs need, the runs go on the fibers the user added between them; if there
// are none, on one fiber added for them (auto), sized to fit. A run keeps
// the strands it holds; a new one takes the next free ones: device by
// device, TX first, then RX, then BiDi, then pairs on odd strands, each
// device starting on a fresh pair. Returns the problems.
export function syncFibers(project, { locName = id => id, uid = () => newId('c') } = {}) {
    const p = project;
    p.runs = p.runs || []; p.channels = p.channels || []; p.cables = p.cables || []; p.racks = p.racks || [];
    const problems = [];
    const ends = p.runs.map(r => runEnds(p, r)).filter(Boolean);
    const live = new Set(ends.map(e => e.run.id));
    p.channels = p.channels.filter(ch => !ch.runId || live.has(ch.runId));
    const chOf = new Map(p.channels.filter(ch => ch.runId).map(ch => [ch.runId, ch]));
    const rackOrder = new Map(p.racks.map((r, i) => [r.id, i]));

    const groups = new Map();
    ends.forEach(e => { const k = pairKey(e.locA, e.locB); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); });

    for (const [key, list] of groups) {
        const manual = p.cables.filter(c => !c.auto && cableKey(c) === key);
        let auto = p.cables.find(c => c.auto && cableKey(c) === key);
        if (!manual.length && !auto) {
            const e0 = list[0];
            auto = { id: uid(), auto: true, autoSize: true, name: `${locName(e0.locA)} ⇄ ${locName(e0.locB)}`, kind: 'tac', strands: 12,
                mode: 'SM', grade: 'OS2', unit: 'ft', length: '', connA: '', connB: '', fromLoc: e0.locA, toLoc: e0.locB,
                labels: 'colors', subunits: false, bad: [], notes: '' };
            p.cables.push(auto);
        }
        const runIds = new Set(list.map(e => e.run.id));
        // The user's own fibers first; the auto fiber while it still carries
        // runs (so adding a fiber doesn't move what is already patched).
        const keepAuto = auto && (!manual.length || p.channels.some(ch => ch.cableId === auto.id && runIds.has(ch.runId)));
        const pool = [...manual, ...(keepAuto ? [auto] : [])];
        const cap = c => (c.auto && c.autoSize !== false ? MAX_AUTO : c.strands);
        const busy = new Map(pool.map(c => {
            const s = new Set((c.bad || []).map(Number));
            p.channels.forEach(ch => { if (ch.cableId === c.id && !runIds.has(ch.runId)) (ch.assigned || []).forEach(v => s.add(Number(v))); });
            return [c.id, s];
        }));
        // Runs that hold good strands on a fiber of this pair keep them.
        // A run that lost only some strands (one of a pair marked bad) keeps
        // the rest, and only the lost ones are replaced.
        const fresh = [], partial = [];
        for (const e of list) {
            const ch = chOf.get(e.run.id);
            const n = portStrands(e.portA);
            const c = ch && pool.find(x => x.id === ch.cableId);
            const want = ch ? (ch.assigned || []).map(Number) : [];
            const fits = c && want.length === n && new Set(want).size === n && want.every(s => s >= 1 && s <= cap(c));
            const good = fits ? want.filter(s => !busy.get(c.id).has(s)) : [];
            if (fits && good.length === n) {
                want.forEach(s => busy.get(c.id).add(s));
                e.cable = c; e.strands = want;
            } else if (good.length) {
                good.forEach(s => busy.get(c.id).add(s));
                partial.push({ e, c, want, good: new Set(good) });
            } else fresh.push(e);
        }
        for (const { e, c, want, good } of partial) {
            const taken = busy.get(c.id), out = [];
            for (const s of want) {
                if (good.has(s)) { out.push(s); continue; }
                let r = 1;
                while (r <= cap(c) && taken.has(r)) r++;
                if (r > cap(c)) break;
                taken.add(r); out.push(r);
            }
            if (out.length === want.length) { e.cable = c; e.strands = out; }
            else { good.forEach(s => taken.delete(s)); fresh.push(e); }
        }
        // New runs, in numbering order.
        fresh.sort((x, y) => ((rackOrder.get(x.rackA.id) ?? 0) - (rackOrder.get(y.rackA.id) ?? 0))
            || (GROUP[x.portA.dir] - GROUP[y.portA.dir]) || (x.rackA.ports.indexOf(x.portA) - y.rackA.ports.indexOf(y.portA)));
        const cursor = new Map(pool.map(c => [c.id, 1]));
        let lastRack = null;
        for (const e of fresh) {
            const n = portStrands(e.portA);
            const newDevice = e.rackA.id !== lastRack;
            lastRack = e.rackA.id;
            let got = null;
            for (const c of pool) {
                const free = s => s >= 1 && s <= cap(c) && !busy.get(c.id).has(s);
                const from = start => {
                    for (let s = start; s + n - 1 <= cap(c); s++) {
                        if (n === 2 && s % 2 === 0) continue;
                        const run = Array.from({ length: n }, (_, k) => s + k);
                        if (run.every(free)) return run;
                    }
                    return null;
                };
                let start = cursor.get(c.id);
                if (newDevice && start % 2 === 0) start++;
                got = from(start) || from(1);
                if (got) { e.cable = c; e.strands = got; got.forEach(s => busy.get(c.id).add(s)); cursor.set(c.id, got[got.length - 1] + 1); break; }
            }
            if (!got) {
                e.cable = null; e.strands = [];
                const names = pool.map(c => c.name).join(' and ');
                problems.push({ runId: e.run.id, msg: `${names} ${pool.length > 1 ? 'are' : 'is'} full. Add another fiber between ${locName(e.locA)} and ${locName(e.locB)}.` });
            }
        }
        // The auto fiber: its strand count and its end connectors.
        if (auto && keepAuto && auto.autoSize !== false) {
            const top = Math.max(0, ...list.filter(e => e.cable === auto).flatMap(e => e.strands));
            const counts = kindOf(auto.kind).counts.length > 1 ? kindOf(auto.kind).counts : kindOf('tac').counts;
            auto.strands = counts.find(n => n >= top) || top;
            const at = end => list.filter(e => e.cable === auto).flatMap(e => {
                const out = [];
                const aEnd = e.locA === auto.fromLoc ? 'a' : 'b';
                if (aEnd === end) out.push([e.portA.connector, portStrands(e.portA)]);
                else if (e.portB) out.push([e.portB.connector, portStrands(e.portB)]);
                return out;
            });
            const cA = commonConnector(at('a')), cB = commonConnector(at('b'));
            auto.connA = cA || cB || auto.connA || 'ST';
            auto.connB = cB && cB !== auto.connA ? cB : '';
            if (list.every(e => e.rackA.mode === 'MM' && (!e.rackB || e.rackB.mode === 'MM'))) { auto.mode = 'MM'; if (!/^OM/.test(auto.grade)) auto.grade = 'OM4'; }
        }
        // Each run's channel.
        for (const e of list) {
            let ch = chOf.get(e.run.id);
            if (!ch) { ch = { id: uid(), runId: e.run.id }; p.channels.push(ch); chOf.set(e.run.id, ch); }
            const c = e.cable;
            const aEnd = !c || e.locA === c.fromLoc ? 'a' : 'b';
            const dir = e.portA.dir;
            const flow = dir === 'duplex' ? 'duplex' : dir === 'bidi' ? 'bidi' : (dir === 'tx') === (aEnd === 'a') ? 'a2b' : 'b2a';
            const [sA, sB] = runSides(e.portA, e.portB);
            if (sA && sA === sB) problems.push({ runId: e.run.id, level: 'warn',
                msg: `Both ends are BiDi ${sA}: ${e.rackA.name} ${e.portA.name} and ${e.farName} ${e.portB.name}. A BiDi A end must meet a B end; swap one of them.` });
            const type = runType(e.portA, e.portB);
            const here = { name: e.rackA.name, port: portLabel(e.portA, sA, type), conn: e.portA.connector, side: sA };
            const there = { name: e.farName || locName(e.locB), port: e.portB ? portLabel(e.portB, sB, type) : portLabel({ name: farName(e.portA) }, sB, type),
                conn: e.portB ? e.portB.connector : '', side: sB };
            const [A, B] = aEnd === 'a' ? [here, there] : [there, here];
            const conv = (side, end) => (c && side.conn && !sameConn(side.conn, connectorAt(c, end)) ? side.conn : '');
            Object.assign(ch, {
                name: e.run.name || `${e.rackA.name} ${e.portA.name}`,
                type, strands: portStrands(e.portA), flow,
                cableId: c ? c.id : '', assigned: [...e.strands],
                aName: A.name, aPort: A.port, bName: B.name, bPort: B.port, aSide: A.side, bSide: B.side,
                aConv: conv(A, 'a'), bConv: conv(B, 'b'), color: e.portA.color || '',
                rackId: e.rackA.id, portId: e.portA.id,
            });
        }
    }
    // An auto fiber with nothing left on it goes.
    const hasManual = k => p.cables.some(c => !c.auto && cableKey(c) === k);
    p.cables = p.cables.filter(c => !c.auto || (groups.has(cableKey(c)) && !hasManual(cableKey(c))) || p.channels.some(ch => ch.cableId === c.id));
    return problems;
}

// Shows from the first device build placed a device with a far end and
// applied a fiber to it. Each of its channels becomes a run to that far end.
export function migrateDevices(project) {
    const p = project;
    if (Array.isArray(p.runs) || !Array.isArray(p.racks) || !p.racks.length) return false;
    p.runs = [];
    for (const ch of p.channels || []) {
        const r = p.racks.find(x => x.id === ch.rackId);
        if (!r || !ch.portId) continue;
        const run = { id: newId('u'), a: { rackId: r.id, portId: ch.portId }, b: { rackId: '', portId: '', locId: r.farLocId || '', name: r.farName || '' } };
        p.runs.push(run);
        ch.runId = run.id;
    }
    p.racks.forEach(r => { delete r.farLocId; delete r.farName; delete r.farDeviceId; });
    return true;
}

// Strand ranges as people say them: "1-4, 9, 13-18".
export function rangeText(strands) {
    const s = [...strands].map(Number).sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i < s.length; i++) {
        let j = i;
        while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
        out.push(j > i ? `${s[i]}–${s[j]}` : `${s[i]}`);
        i = j;
    }
    return out.join(', ');
}

export { channelTypeOf };
