// Open EIC - the device library and "Apply fiber".
//
// A device is either one channel of something (a BiDi SFP, an SDI
// transmitter) or a rack holding many. Each port says what it carries, which
// way it runs from the rack it is in, how many strands it takes and the
// connector on its panel. A show places devices at a location, names what is
// at the far end, then applies a fiber to one or more of them: every port
// becomes a channel on that fiber with its strands numbered for you.
import { channelTypeOf, connectorAt } from './shared.js';

// How a port runs, seen from the rack it is in.
export const PORT_DIRS = {
    tx: { label: 'TX (sends out of this rack)', short: 'TX', strands: 1 },
    rx: { label: 'RX (comes into this rack)', short: 'RX', strands: 1 },
    bidi: { label: 'BiDi (both ways on one strand)', short: 'BiDi', strands: 1 },
    duplex: { label: 'Duplex pair (TX + RX)', short: 'Duplex', strands: 2 },
};

// Label colours a port can wear on the rack (Network A blue, B purple...).
export const PORT_COLORS = {
    '': 'None', blue: 'Blue', purple: 'Purple', red: 'Red', green: 'Green',
    yellow: 'Yellow', orange: 'Orange', white: 'White', black: 'Black', gray: 'Gray',
};
export const PORT_COLOR_HEX = {
    blue: '#1F5FA8', purple: '#7A3F9E', red: '#B82535', green: '#1A9A48', yellow: '#EDD31C',
    orange: '#F28020', white: '#F5F5F5', black: '#1A1A1A', gray: '#8A8A8A',
};

const pid = (() => { let n = 0; return p => `${p}${(++n).toString(36)}${Math.random().toString(36).slice(2, 6)}`; })();

const port = (name, type, dir, connector, extra = {}) => ({
    id: pid('p'), name, type, dir, strands: PORT_DIRS[dir].strands, connector, equip: '', color: '', ...extra,
});

// The devices every new library starts with.
export function builtinLibrary() {
    const hut = n => port(`HUT ${n}`, 'camera', 'duplex', 'ST', { note: 'Multidyne HUT' });
    return [
        {
            id: 'cv-shed', name: 'CV Shed', kind: 'rack', builtin: true,
            notes: 'Control Video camera shed rack. All fiber ports are ST.',
            ports: [
                ...[1, 2, 3, 4].map(n => port(`SDI TX ${n}`, 'sdi', 'tx', 'ST', { note: '12G-SDI' })),
                ...[1, 2, 3, 4].map(n => port(`SDI RX ${n}`, 'sdi', 'rx', 'ST', { note: '12G-SDI' })),
                port('Network A', 'sfp-bidi', 'bidi', 'ST', { equip: 'LC', color: 'blue', note: 'BiDi SFP' }),
                port('Network B', 'sfp-bidi', 'bidi', 'ST', { equip: 'LC', color: 'purple', note: 'BiDi SFP' }),
                port('Audio A', 'audio', 'bidi', 'ST', { note: '2x2 analog XLR' }),
                port('Audio B', 'audio', 'bidi', 'ST', { note: '2x2 analog XLR' }),
                hut(1), hut(2), hut(3),
            ],
        },
        { id: 'multidyne-hut', name: 'Multidyne HUT', kind: 'single', builtin: true, notes: '', ports: [port('HUT', 'camera', 'duplex', 'ST')] },
        { id: 'bidi-sfp', name: 'BiDi SFP', kind: 'single', builtin: true, notes: '', ports: [port('SFP', 'sfp-bidi', 'bidi', 'LC')] },
        { id: 'sdi-tx', name: 'SDI fiber TX', kind: 'single', builtin: true, notes: '', ports: [port('SDI TX', 'sdi', 'tx', 'ST')] },
        { id: 'sdi-rx', name: 'SDI fiber RX', kind: 'single', builtin: true, notes: '', ports: [port('SDI RX', 'sdi', 'rx', 'ST')] },
    ];
}

export const portStrands = p => (p.dir === 'duplex' ? 2 : 1);
export const deviceStrands = d => (d.ports || []).reduce((n, p) => n + portStrands(p), 0);

// The name a port has at the far end: TX there is RX here, and back.
export function mirrorName(name) {
    return String(name || '').replace(/\b(TX|RX|Tx|Rx|tx|rx)\b/g, m => (
        { TX: 'RX', RX: 'TX', Tx: 'Rx', Rx: 'Tx', tx: 'rx', rx: 'tx' }[m]));
}

// Ports grouped the way strands are numbered: everything that sends first,
// then everything that receives, then single-strand BiDi, then duplex pairs
// (each pair on an odd strand). Panel order holds inside each group.
const GROUP = { tx: 0, rx: 1, bidi: 2, duplex: 3 };
export function numberingOrder(ports) {
    return ports.map((p, i) => ({ p, i })).sort((x, y) => (GROUP[x.p.dir] - GROUP[y.p.dir]) || (x.i - y.i)).map(x => x.p);
}

// A placed device: the ports it holds (a copy, so the show opens anywhere),
// where it is and what is at the far end.
export function placeDevice(device, { name, locId, farLocId, farName, farDeviceId }) {
    return {
        id: pid('r'), deviceId: device.id, deviceName: device.name, kind: device.kind,
        name: name || device.name, locId: locId || '', farLocId: farLocId || '', farName: farName || '',
        farDeviceId: farDeviceId || '',
        ports: (device.ports || []).map(p => ({ ...p })),
    };
}

// The free, good strands of a fiber, given the channels already on it.
export function freeStrands(project, cable, ignoreChannelIds = new Set()) {
    const busy = new Set((cable.bad || []).map(Number));
    for (const ch of project.channels || []) {
        if (ch.cableId === cable.id && !ignoreChannelIds.has(ch.id)) (ch.assigned || []).forEach(s => busy.add(Number(s)));
    }
    const out = [];
    for (let s = 1; s <= cable.strands; s++) if (!busy.has(s)) out.push(s);
    return out;
}

// Which end of a fiber a placed device sits at: 'a', 'b' or null.
export function endOf(cable, rack) {
    if (cable.fromLoc === rack.locId && (!rack.farLocId || cable.toLoc === rack.farLocId)) return 'a';
    if (cable.toLoc === rack.locId && (!rack.farLocId || cable.fromLoc === rack.farLocId)) return 'b';
    return null;
}

// Works out what applying fibers to placed devices would do, without
// changing anything. `racks` in the order picked; `cableIds` the fibers to
// fill, in order (a second one only when the user agreed to split).
// Options: align (1 or 2: each device starts on a fresh pair; 12: on the
// next 12-strand boundary).
// Returns { rows:[{rack, port, cableId, strands}], needed, free, fits,
//   short, split, problems:[...] }.
export function planApply(project, racks, cableIds, opts = {}) {
    const align = opts.align || 2;
    const cables = cableIds.map(id => (project.cables || []).find(c => c.id === id)).filter(Boolean);
    const problems = [];
    const ignore = new Set((project.channels || []).filter(ch => racks.some(r => r.id === ch.rackId)).map(ch => ch.id));
    const pool = cables.map(c => ({ c, free: new Set(freeStrands(project, c, ignore)), cursor: 1 }));
    const needed = racks.reduce((n, r) => n + deviceStrands(r), 0);
    const free = pool.reduce((n, x) => n + x.free.size, 0);
    for (const r of racks) {
        for (const x of pool) if (!endOf(x.c, r)) problems.push(`${x.c.name} doesn't run between ${r.name}'s location and its far end.`);
    }
    const rows = [];
    let at = 0;
    const roundUp = (s, a) => (a <= 1 ? s : Math.ceil((s - 1) / a) * a + 1);
    const take = (x, n, start) => {
        for (let s = start; s + n - 1 <= x.c.strands; s += (n === 2 ? 2 : 1)) {
            if (n === 2 && s % 2 === 0) continue;
            const run = Array.from({ length: n }, (_, k) => s + k);
            if (run.every(v => x.free.has(v))) return run;
        }
        return null;
    };
    let short = 0;
    for (const r of racks) {
        let first = true;
        for (const p of numberingOrder(r.ports || [])) {
            const n = portStrands(p);
            let got = null;
            while (at < pool.length && !got) {
                const x = pool[at];
                const start = first ? roundUp(x.cursor, align) : x.cursor;
                got = take(x, n, start);
                if (!got && first && start !== x.cursor) got = take(x, n, x.cursor);
                if (!got) got = take(x, n, 1);
                if (got) {
                    got.forEach(s => x.free.delete(s));
                    x.cursor = got[got.length - 1] + 1;
                    rows.push({ rack: r, port: p, cableId: x.c.id, strands: got });
                } else at++;
            }
            if (!got) { short += n; rows.push({ rack: r, port: p, cableId: '', strands: [] }); }
            first = false;
        }
    }
    const used = new Set(rows.filter(x => x.cableId).map(x => x.cableId));
    return { rows, needed, free, fits: short === 0, short, split: used.size > 1, problems: [...new Set(problems)] };
}

// The channel a planned row becomes. The device's end of the fiber gets its
// own name and port; the far end gets the far name and the mirrored port.
export function channelFromRow(project, row) {
    const { rack: r, port: p } = row;
    const c = (project.cables || []).find(x => x.id === row.cableId);
    const end = c ? endOf(c, r) || 'a' : 'a';
    const t = channelTypeOf(p.type);
    let flow = p.dir === 'duplex' ? 'duplex' : p.dir === 'bidi' ? 'bidi' : null;
    if (!flow) flow = (p.dir === 'tx') === (end === 'a') ? 'a2b' : 'b2a';
    const here = { name: r.name, port: portLabel(p) };
    const there = { name: r.farName || '', port: r.farDeviceId || r.farName ? mirrorPortLabel(p) : '' };
    const [A, B] = end === 'a' ? [here, there] : [there, here];
    const conv = cableEnd => {
        if (!c) return '';
        const atDevice = cableEnd === end;
        if (!atDevice && !r.farDeviceId) return '';
        return p.connector && p.connector !== connectorAt(c, cableEnd) ? p.connector : '';
    };
    return {
        id: pid('c'), rackId: r.id, portId: p.id,
        name: `${r.name} ${p.name}`, type: p.type || 'other', strands: portStrands(p), flow,
        cableId: row.cableId, assigned: [...row.strands],
        aName: A.name, aPort: A.port, bName: B.name, bPort: B.port,
        aConv: conv('a'), bConv: conv('b'),
        color: p.color || '',
    };
}

// "Network A (LC → ST)": a port shows what the gear plugs in with when the
// panel converts it.
export function portLabel(p) {
    return p.equip && p.equip !== p.connector ? `${p.name} (${p.equip} → ${p.connector})` : p.name;
}
function mirrorPortLabel(p) { return portLabel({ ...p, name: mirrorName(p.name) }); }

// Apply a plan: the devices' old channels go and the new ones take their
// place, each holding its strands.
export function applyPlan(project, plan) {
    const ids = new Set(plan.rows.map(x => x.rack.id));
    project.channels = (project.channels || []).filter(ch => !ids.has(ch.rackId));
    const made = plan.rows.filter(x => x.cableId).map(row => channelFromRow(project, row));
    project.channels.push(...made);
    return made;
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
