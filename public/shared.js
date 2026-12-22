// Open EIC - the rules both the editor and the phone view share:
// the strand colour code, the cable / connector / device catalogs, the
// auto-assign, and which end of a pair transmits.

// TIA-598 colour code, strand 1..12, with the swatch painted for each
// (the same swatches LED Raster Designer paints).
export const FIBER_COLORS = [
    ['Blue', '#1F5FA8'], ['Orange', '#F28020'], ['Green', '#1A9A48'],
    ['Brown', '#7A4A2E'], ['Slate', '#8A8A8A'], ['White', '#F5F5F5'],
    ['Red', '#B82535'], ['Black', '#1A1A1A'], ['Yellow', '#EDD31C'],
    ['Violet', '#7A3F9E'], ['Rose', '#E09BA8'], ['Aqua', '#5EBFC2'],
];

// One strand as the paper says it. 1-12 Blue..Aqua; past 12 the colours
// repeat the same 12 colours with no tracer ("13 Blue", "14 Orange").
// A cable built from 12-strand sub-units reads "Orange unit · 2 Orange";
// a cable labelled in numbers reads just "14".
export function strandName(n, cable) {
    const c = cable || {};
    const num = parseInt(n, 10);
    if (!Number.isFinite(num) || num < 1) return String(n);
    if (c.labels === 'numbers') return String(num);
    const color = FIBER_COLORS[(num - 1) % 12][0];
    if (c.subunits) {
        const unit = FIBER_COLORS[(Math.ceil(num / 12) - 1) % 12][0];
        return `${unit} unit · ${((num - 1) % 12) + 1} ${color}`;
    }
    // past 12 the colour code just starts over: 13 Blue, 14 Orange... (no tracer)
    return `${num} ${color}`;
}

// The swatch a strand wears: its colour (past 12 the colours repeat).
export function strandSwatch(n, cable) {
    const c = cable || {};
    const num = parseInt(n, 10);
    if (!Number.isFinite(num) || num < 1) return { base: '#777777', tracer: null };
    const base = FIBER_COLORS[(num - 1) % 12][1];
    return { base, tracer: null };
}

export function swatchHTML(n, cable) {
    const s = strandSwatch(n, cable);
    const bg = s.tracer
        ? `background:linear-gradient(135deg, ${s.base} 0 38%, ${s.tracer} 38% 62%, ${s.base} 62%)`
        : `background:${s.base}`;
    return `<i class="sw" style="${bg}"></i>`;
}

// ---- Cable catalog -----------------------------------------------------
// Every common way fiber gets run on a show. `counts` are offered; any count
// can be typed. `ends` is the connector a kind always wears (blank = choose).
export const CABLE_KINDS = [
    { id: 'tac', label: 'TAC (tactical, fan-out ends)', short: 'TAC', counts: [2, 4, 6, 8, 12, 24, 48, 72, 96, 144], strands: 12, ends: '' },
    { id: 'mtp', label: 'MTP / MPO trunk', short: 'MTP', counts: [8, 12, 16, 24, 32, 48, 72, 96, 144], strands: 12, ends: 'MTP / MPO-12' },
    { id: 'smpte', label: 'SMPTE 311M hybrid camera cable', short: 'SMPTE', counts: [2], strands: 2, ends: 'SMPTE 304M (LEMO 3K.93C)' },
    { id: 'opticalcon-duo', label: 'Neutrik opticalCON DUO', short: 'opticalCON DUO', counts: [2], strands: 2, ends: 'opticalCON DUO' },
    { id: 'opticalcon-quad', label: 'Neutrik opticalCON QUAD', short: 'opticalCON QUAD', counts: [4], strands: 4, ends: 'opticalCON QUAD' },
    { id: 'opticalcon-mtp', label: 'Neutrik opticalCON MTP', short: 'opticalCON MTP', counts: [12, 24], strands: 12, ends: 'opticalCON MTP' },
    { id: 'expanded-beam', label: 'Expanded beam (Fibreco / HMA / QPC)', short: 'Expanded beam', counts: [2, 4, 8, 12], strands: 4, ends: 'Expanded beam' },
    { id: 'tfoca', label: 'TFOCA-II (tactical, hermaphroditic)', short: 'TFOCA-II', counts: [4], strands: 4, ends: 'TFOCA-II' },
    { id: 'breakout', label: 'Breakout cable (sub-jacketed legs)', short: 'Breakout', counts: [2, 4, 6, 8, 12, 24], strands: 12, ends: '' },
    { id: 'distribution', label: 'Distribution / install trunk (patch panel ends)', short: 'Distribution', counts: [6, 12, 24, 48, 72, 96, 144], strands: 24, ends: '' },
    { id: 'patch', label: 'Patch cord (simplex / duplex jumper)', short: 'Patch', counts: [1, 2], strands: 2, ends: '' },
    { id: 'other', label: 'Other', short: 'Fiber', counts: [1, 2, 4, 6, 8, 12, 24, 48], strands: 2, ends: '' },
];

export const CONNECTORS = [
    'LC duplex', 'LC', 'SC duplex', 'SC', 'ST', 'FC', 'E2000', 'MU',
    'MTP / MPO-8', 'MTP / MPO-12', 'MTP / MPO-16', 'MTP / MPO-24',
    'opticalCON DUO', 'opticalCON QUAD', 'opticalCON MTP',
    'SMPTE 304M (LEMO 3K.93C)', 'Expanded beam', 'TFOCA-II',
    'Patch panel', 'Splice / pigtail',
];

// Single mode and multimode, with the grades a cable may be marked with.
export const MODES = { SM: 'Single mode', MM: 'Multimode' };
export const GRADES = { SM: ['OS2', 'OS1'], MM: ['OM4', 'OM3', 'OM5', 'OM2', 'OM1'] };

// ---- What plugs in -------------------------------------------------------
// A channel is one signal on a fiber: its type sets how many strands it
// takes (`strands`) and how they run (`flow`).
export const CHANNEL_TYPES = [
    { id: 'sdi', label: 'SDI / BNC (one way)', short: 'SDI', strands: 1, flow: 'a2b' },
    { id: 'sdi-12g', label: '12G-SDI (one way)', short: '12G-SDI', strands: 1, flow: 'a2b' },
    { id: 'sdi-3g', label: '3G-SDI (one way)', short: '3G-SDI', strands: 1, flow: 'a2b' },
    { id: 'sdi-trx', label: 'SDI / BNC transceiver (TX + RX)', short: 'SDI TRX', strands: 2, flow: 'duplex' },
    { id: 'sfp', label: 'SFP / SFP+ (duplex)', short: 'SFP', strands: 2, flow: 'duplex' },
    { id: 'sfp-bidi', label: 'BiDi SFP (single strand)', short: 'BiDi SFP', strands: 1, flow: 'bidi' },
    { id: 'qsfp', label: 'QSFP SR4 / PSM4 (8 strands)', short: 'QSFP', strands: 8, flow: 'duplex' },
    { id: 'network', label: 'Network / Ethernet', short: 'Network', strands: 2, flow: 'duplex' },
    { id: 'dante', label: 'Dante / AES67', short: 'Dante', strands: 2, flow: 'duplex' },
    { id: 'madi', label: 'MADI', short: 'MADI', strands: 2, flow: 'duplex' },
    { id: 'audio', label: 'Analog audio over fiber', short: 'Audio', strands: 1, flow: 'bidi' },
    { id: 'intercom', label: 'Intercom', short: 'Intercom', strands: 2, flow: 'duplex' },
    { id: 'camera', label: 'Camera (fiber camera / CCU)', short: 'Camera', strands: 2, flow: 'straight' },
    { id: 'led', label: 'LED processor (OPT, duplex)', short: 'LED Duplex', strands: 2, flow: 'duplex' },
    { id: 'led-bidi', label: 'LED processor (OPT, BiDi single strand)', short: 'LED BiDi', strands: 1, flow: 'bidi' },
    { id: 'opticalcon-duo', label: 'opticalCON DUO (2 strands)', short: 'opticalCON DUO', strands: 2, flow: 'duplex' },
    { id: 'opticalcon-quad', label: 'opticalCON QUAD (4 strands)', short: 'opticalCON QUAD', strands: 4, flow: 'duplex' },
    { id: 'kvm', label: 'KVM extender', short: 'KVM', strands: 2, flow: 'duplex' },
    { id: 'tally', label: 'Tally / GPIO', short: 'Tally', strands: 2, flow: 'duplex' },
    { id: 'other', label: 'Other', short: 'Other', strands: 2, flow: 'duplex' },
];

export const FLOWS = {
    duplex: 'Duplex pairs (TX/RX flip ends)',
    a2b: 'One way, A end sends',
    b2a: 'One way, B end sends',
    bidi: 'BiDi (both ways on each strand)',
    straight: 'Straight through (A to A, B to B)',
};

// How a link's strands run. Camera HUTs (MultiDyne and the like) have an
// A and a B ST port that go A to A and B to B, so a camera that an older
// show saved as a duplex pair reads as straight through.
export function flowOf(link) {
    const n = (link && link.strands) || 1;
    const flow = (link && link.flow) || (n === 1 ? 'a2b' : 'duplex');
    return link && link.type === 'camera' && flow === 'duplex' ? 'straight' : flow;
}

export const kindOf = id => CABLE_KINDS.find(k => k.id === id) || CABLE_KINDS[CABLE_KINDS.length - 1];
export const channelTypeOf = id => CHANNEL_TYPES.find(t => t.id === id) || CHANNEL_TYPES[CHANNEL_TYPES.length - 1];

export function lengthText(c) {
    const v = Number(c && c.length);
    if (!v) return '';
    return c.unit === 'm' ? `${v} m` : `${v}'`;
}

// A fiber is named by the places it runs between: "TRUCK → FOH" (as the sheet reads, left to right). Two fibers
// between the same places get " 2", " 3" after it. The label is written to
// c.name (every screen reads it from there) each time the show is worked out.
export function labelCables(project) {
    const list = (project && project.locations) || [];
    const locs = new Map(list.map(l => [l.id, String(l.name || '').trim()]));
    const at = id => list.findIndex(l => l.id === id);
    const seen = {};
    for (const c of (project && project.cables) || []) {
        // read in the order the sheet does: the earlier location on the left
        const [x, y] = at(c.fromLoc) <= at(c.toLoc) ? [c.fromLoc, c.toLoc] : [c.toLoc, c.fromLoc];
        const base = `${locs.get(x) || '?'} → ${locs.get(y) || '?'}`;
        const pair = [c.fromLoc, c.toLoc].sort().join('|');
        seen[pair] = (seen[pair] || 0) + 1;
        c.name = seen[pair] > 1 ? `${base} ${seen[pair]}` : base;
    }
}

// The fiber's type for the bubble: "TAC 24 ST", "MTP 24", "opticalCON DUO 2".
// The end connector joins it unless the type already names it.
export function cableTypeLine(c) {
    const k = kindOf(c.kind), title = `${k.short} ${c.strands}`;
    const conn = connectorText(c).replace(/ duplex/g, '').replace(/ \(.*?\)/g, '').trim();
    const named = conn && k.short.toLowerCase().includes(conn.toLowerCase().split('/')[0].trim().split(' ')[0]);
    return conn && !named ? `${title} ${conn}` : title;
}

export function cableTitle(c) {
    const k = kindOf(c.kind);
    return `${k.short} ${c.strands}`;
}

// "TAC C · TAC 24 · 500' · Single mode" - the pill on the diagram.
export function cablePill(c) {
    const parts = [c.name || cableTitle(c), cableTitle(c)];
    const len = lengthText(c);
    if (len) parts.push(len);
    parts.push(MODES[c.mode] || '');
    return parts.filter(Boolean).join(' · ');
}

// The connector a fiber wears at one end ('a' = its fromLoc end).
export function connectorAt(c, end) {
    const a = c.connA || kindOf(c.kind).ends || '';
    return end === 'a' ? a : (c.connB || a);
}

// A channel's converter at one end: "ST → LC duplex", or '' for none.
export function converterText(ch, c, end) {
    const to = end === 'a' ? ch.aConv : ch.bConv;
    if (!to) return '';
    const from = (end === 'a' ? ch.aBarrel : ch.bBarrel) || (c ? connectorAt(c, end) : '');
    return from ? `${from} → ${to}` : `→ ${to}`;
}

export function connectorText(c) {
    const a = c.connA || kindOf(c.kind).ends || '';
    const b = c.connB || a;
    if (!a && !b) return '';
    return a === b ? a : `${a} / ${b}`;
}

// ---- Roles ------------------------------------------------------------------
// What a link's i-th strand does at one end ('a' or 'b' of the LINK).
// Duplex: the odd strand of each pair transmits at the A end and so
// receives at the B end - the pair flips between its ends, as on the
// patch sheet (Shed "TX 1, RX 1" / Truck "RX 1, TX 1").
export function strandRole(link, i, end) {
    const n = link.strands || 1;
    const flow = flowOf(link);
    if (flow === 'bidi') {
        const side = end === 'a' ? link.aSide : end === 'b' ? link.bSide : '';
        return n > 1 ? `BiDi ${i + 1}` : side ? `BiDi ${side}` : 'BiDi';
    }
    if (flow === 'a2b' || flow === 'b2a') {
        const sends = (flow === 'a2b') === (end === 'a');
        return (sends ? 'TX' : 'RX') + (n > 1 ? ` ${i + 1}` : '');
    }
    const pair = Math.floor(i / 2) + 1;
    const odd = i % 2 === 0;
    if (n % 2 === 1 && i === n - 1) return 'Spare';
    // Straight through: the same letter at both ends.
    if (flow === 'straight') return (odd ? 'A' : 'B') + (n > 2 ? ` ${pair}` : '');
    const tx = odd === (end === 'a');
    return (tx ? 'TX' : 'RX') + (n > 2 ? ` ${pair}` : '');
}

// The strands of a link at one end, transmit first within each pair - so
// the far end lists "2 Orange, 1 Blue".
export function strandsAtEnd(link, strands, end) {
    const rows = strands.map((s, i) => ({ strand: s, i, role: strandRole(link, i, end) }));
    if (flowOf(link) !== 'duplex') return rows;
    const out = [];
    for (let i = 0; i < rows.length; i += 2) {
        const pair = rows.slice(i, i + 2);
        pair.sort((x, y) => (x.role.startsWith('TX') ? 0 : 1) - (y.role.startsWith('TX') ? 0 : 1));
        out.push(...pair);
    }
    return out;
}

// ---- Auto-assign ------------------------------------------------------------
// Pick `n` free strands on a cable of `total`: a run that starts on a
// group boundary first (1, 3, 5... for a pair; 1, 5, 9... for four), then
// any whole pairs, then any free strands at all (flagged split).
// What an unpatched port (added at a location, its A end there) is: a TX
// sends, an RX receives, an A or B side of a BiDi pair, or a pair that is the
// same at both ends. A TX fits an RX, an A a B, and both must be the same kind.
export const signalRole = ch => (ch.aSide ? ch.aSide : ch.flow === 'a2b' ? 'tx' : ch.flow === 'b2a' ? 'rx' : 'sym');
export const signalFits = (x, y) => x.type === y.type && (x.strands || 1) === (y.strands || 1)
    && signalRole(y) === ({ tx: 'rx', rx: 'tx', A: 'B', B: 'A', sym: 'sym' })[signalRole(x)];

export function pickStrands(total, n, unavailable) {
    const free = s => s >= 1 && s <= total && !unavailable.has(s);
    const runFrom = s => {
        for (let k = 0; k < n; k++) if (!free(s + k)) return null;
        return Array.from({ length: n }, (_, k) => s + k);
    };
    const aligns = [...new Set([n, 2, 1])].filter(a => a >= 1 && a <= n);
    for (const a of aligns) {
        for (let s = 1; s + n - 1 <= total; s += a) {
            const r = runFrom(s);
            if (r) return { strands: r, split: false };
        }
    }
    const picked = [];
    if (n % 2 === 0) {
        for (let s = 1; s < total && picked.length < n; s += 2) {
            if (free(s) && free(s + 1)) picked.push(s, s + 1);
        }
    }
    for (let s = 1; s <= total && picked.length < n; s++) {
        if (free(s) && !picked.includes(s)) picked.push(s);
    }
    if (picked.length < n) return null;
    return { strands: picked.slice(0, n), split: true };
}

// Works out every channel's strands. A channel keeps the strands it holds
// (`assigned`) while they are good, free and on its fiber; any other takes
// the first free strands on its fiber, in list order. Returns
// { assignments, problems, usage }:
//   assignments[channelId] = { cableId, strands:[...], reversed:false, split, moved }
//   usage[cableId][strand] = channelId
// The A end of a channel is always its fiber's A end (the cable's fromLoc).
export function autoAssign(project) {
    const p = project || {};
    labelCables(p);
    const cables = p.cables || [];
    const channels = p.channels || [];
    const usage = {};
    cables.forEach(c => { usage[c.id] = {}; });
    const assignments = {};
    const problems = [];
    const unavailable = c => {
        const s = new Set((c.bad || []).map(Number));
        Object.keys(usage[c.id]).forEach(k => s.add(Number(k)));
        return s;
    };
    const take = (ch, c, strands, extra) => {
        strands.forEach(s => { usage[c.id][s] = ch.id; });
        assignments[ch.id] = { cableId: c.id, strands, reversed: false, split: false, moved: false, ...extra };
    };
    const count = ch => Math.max(1, parseInt(ch.strands, 10) || 1);

    // A channel that lost only some of its strands (one strand of a pair
    // marked bad) keeps the good ones; only the lost ones are replaced.
    const partial = new Map();
    for (const ch of channels) {
        const c = cables.find(x => x.id === ch.cableId);
        const want = (ch.assigned || []).map(Number);
        if (!c || want.length !== count(ch) || new Set(want).size !== want.length || !want.every(s => s >= 1 && s <= c.strands)) continue;
        const busy = unavailable(c);
        const good = want.filter(s => !busy.has(s));
        if (good.length === want.length) take(ch, c, want);
        else if (good.length) { good.forEach(s => { usage[c.id][s] = ch.id; }); partial.set(ch.id, { c, want, good: new Set(good) }); }
    }
    for (const [id, { c, want, good }] of partial) {
        const ch = channels.find(x => x.id === id);
        const busy = unavailable(c);
        const out = [], lost = [], now = [];
        for (const s of want) {
            if (good.has(s)) { out.push(s); continue; }
            let r = 1;
            while (r <= c.strands && (busy.has(r) || out.includes(r))) r++;
            if (r > c.strands) break;
            busy.add(r); out.push(r); lost.push(s); now.push(r);
        }
        if (out.length !== want.length) { good.forEach(s => { delete usage[c.id][s]; }); continue; }
        take(ch, c, out, { split: true, moved: true });
        problems.push({ linkId: ch.id, level: 'warn', msg: `Strand ${lost.join(', ')} ${lost.length > 1 ? 'were' : 'was'} bad or taken, so ${now.join(', ')} took ${lost.length > 1 ? 'their' : 'its'} place. The other strands stay.` });
    }
    for (const ch of channels) {
        if (assignments[ch.id]) continue;
        const c = cables.find(x => x.id === ch.cableId);
        if (!c && ch.homeLoc) { problems.push({ linkId: ch.id, level: 'warn', unpatched: true, msg: 'Not patched yet: drag its port onto a fiber on the node graph.' }); continue; }
        if (!c) { problems.push({ linkId: ch.id, msg: 'Pick the fiber this channel runs on.' }); continue; }
        const pick = pickStrands(c.strands, count(ch), unavailable(c));
        if (!pick) { problems.push({ linkId: ch.id, msg: `${c.name || 'Its fiber'} has no ${count(ch)} good strand${count(ch) > 1 ? 's' : ''} left.` }); continue; }
        const had = (ch.assigned || []).length > 0;
        take(ch, c, pick.strands, { split: pick.split, moved: had });
        if (had) problems.push({ linkId: ch.id, level: 'warn', msg: `Its strands were bad or taken, so it moved to ${pick.strands.join(', ')}.` });
        else if (pick.split) problems.push({ linkId: ch.id, level: 'warn', msg: 'Its strands are not side by side on the fiber.' });
    }
    const out = { assignments, problems, usage };
    out.barrels = planBarrels(p, out);
    problems.push(...out.barrels.problems);
    return out;
}

// ---- Barrels ----------------------------------------------------------------
// A barrel couples a fiber's strand to something at one end: to a converter
// jumper or straight to the gear (ch.aBarrel / ch.bBarrel: the connector on
// the barrel's out side, '' for none), or to a strand of another fiber, so a
// line runs on through (ch.aJoin / ch.bJoin: the other channel's id). Every
// location's barrels sit on one barrel panel there, numbered B1, B2... in
// fiber and strand order.
const ln = (le, k) => (le === 'a' ? 'a' : 'b') + k;
export const barrelOut = (ch, le) => ch[ln(le, 'Barrel')] || '';
export const joinOf = (ch, le) => ch[ln(le, 'Join')] || '';

// The cable end ('a' = fromLoc) where a channel's link end sits, and its location.
export function cableEndOf(asg, le) { return linkEndAtCableEnd(asg, 'a') === le ? 'a' : 'b'; }
export function endLocation(project, result, ch, le) {
    const asg = result.assignments[ch.id];
    const c = asg && (project.cables || []).find(x => x.id === asg.cableId);
    if (!c) return '';
    return cableEndOf(asg, le) === 'a' ? c.fromLoc : c.toLoc;
}

// The other channel's end that a joined end meets: the one at the same place.
export function joinedEnd(project, result, ch, le) {
    const id = joinOf(ch, le);
    const other = id && (project.channels || []).find(x => x.id === id);
    if (!other || other === ch) return null;
    const here = endLocation(project, result, ch, le);
    if (!here) return null;
    const ends = ['a', 'b'].filter(e => endLocation(project, result, other, e) === here);
    if (!ends.length) return null;
    const back = ends.find(e => joinOf(other, e) === ch.id) || ends[0];
    return { ch: other, le: back };
}

// Which strand of the other fiber each strand meets in the barrel: what one
// end sends, the other end's strand carries on (TX meets the strand that
// transmits onward), straight-through and BiDi strands keep their order.
export function pairStrands(ch, le, other, ole, result) {
    const a = result.assignments[ch.id].strands, b = result.assignments[other.id].strands;
    const flip = r => (r.startsWith('TX') ? r.replace('TX', 'RX') : r.startsWith('RX') ? r.replace('RX', 'TX') : r);
    const used = new Set();
    return a.map((s, i) => {
        const want = flip(strandRole(ch, i, le).replace(/ \d+$/, ''));
        let j = b.findIndex((_, k) => !used.has(k) && strandRole(other, k, ole).replace(/ \d+$/, '') === want);
        if (j < 0) j = b.findIndex((_, k) => !used.has(k));
        if (j < 0) return null;
        used.add(j);
        return b[j];
    });
}

// Follow a line through its barrels to the gear at the far end.
export function throughEnd(project, result, ch, le) {
    const seen = new Set();
    let cur = { ch, le };
    const hops = [];
    for (;;) {
        const j = joinedEnd(project, result, cur.ch, cur.le);
        if (!j || seen.has(j.ch.id)) return { ...cur, hops };
        seen.add(cur.ch.id);
        hops.push(j);
        cur = { ch: j.ch, le: j.le === 'a' ? 'b' : 'a' };
    }
}

export function planBarrels(project, result) {
    const locs = project.locations || [], cables = project.cables || [];
    const order = new Map(cables.map((c, i) => [c.id, i]));
    const byLoc = new Map(), byEnd = new Map(), problems = [], done = new Set();
    const chs = (project.channels || []).filter(ch => result.assignments[ch.id]).sort((x, y) => {
        const a = result.assignments[x.id], b = result.assignments[y.id];
        return (order.get(a.cableId) ?? 0) - (order.get(b.cableId) ?? 0) || Math.min(...a.strands) - Math.min(...b.strands);
    });
    const cableOf = ch => cables.find(c => c.id === result.assignments[ch.id].cableId);
    const add = (loc, row) => {
        if (!byLoc.has(loc)) byLoc.set(loc, []);
        const list = byLoc.get(loc);
        row.n = `B${list.length + 1}`;
        list.push(row);
        for (const [c, e] of row.ends) {
            const k = `${c}|${e}`;
            if (!byEnd.has(k)) byEnd.set(k, []);
            byEnd.get(k).push(row);
        }
    };
    for (const ch of chs) {
        for (const le of ['a', 'b']) {
            if (done.has(`${ch.id}|${le}`)) continue;
            const loc = endLocation(project, result, ch, le), c = cableOf(ch), ce = cableEndOf(result.assignments[ch.id], le);
            const strands = result.assignments[ch.id].strands;
            if (joinOf(ch, le)) {
                const j = joinedEnd(project, result, ch, le);
                if (!j || !result.assignments[j.ch.id]) {
                    const o = (project.channels || []).find(x => x.id === joinOf(ch, le));
                    problems.push({ linkId: ch.id, msg: o ? `It is barreled to ${o.name || 'a channel'}, but they don't meet at ${(locs.find(l => l.id === loc) || {}).name || 'that end'}.` : 'The channel it was barreled to is gone.' });
                    continue;
                }
                done.add(`${j.ch.id}|${j.le}`);
                const c2 = cableOf(j.ch), ce2 = cableEndOf(result.assignments[j.ch.id], j.le);
                const s2 = result.assignments[j.ch.id].strands;
                if (s2.length !== strands.length) problems.push({ linkId: ch.id, level: 'warn', msg: `It has ${strands.length} strand${strands.length > 1 ? 's' : ''} but ${j.ch.name || 'the channel'} it is barreled to has ${s2.length}.` });
                const pairs = pairStrands(ch, le, j.ch, j.le, result);
                strands.forEach((s, i) => {
                    if (pairs[i] == null) return;
                    const f1 = connectorAt(c, ce), f2 = connectorAt(c2, ce2);
                    add(loc, { kind: 'join', loc, ends: [[ch.id, le], [j.ch.id, j.le]], ch, le, cable: c, strand: s,
                        other: j.ch, ole: j.le, cable2: c2, strand2: pairs[i], type: barrelType(f1, f2) });
                });
            } else if (barrelOut(ch, le)) {
                const f = connectorAt(c, ce), out = barrelOut(ch, le);
                const conv = ch[ln(le, 'Conv')] || '';
                strands.forEach(s => add(loc, { kind: 'end', loc, ends: [[ch.id, le]], ch, le, cable: c, strand: s,
                    type: barrelType(f, out), out, conv }));
            }
        }
    }
    return { byLoc, problems, at: (chId, le) => byEnd.get(`${chId}|${le}`) || [] };
}

const bare = x => String(x || '').replace(/ duplex$/, '');
export function barrelType(a, b) {
    const x = bare(a) || '?', y = bare(b || a) || '?';
    return x === y ? `${x}–${y}` : `${x}–${y} hybrid`;
}
// "B1–B2" or "B1, B3" for one end's barrels.
export function barrelNames(rows) {
    const ns = rows.map(r => +r.n.slice(1));
    if (!ns.length) return '';
    if (ns.every((n, i) => !i || n === ns[i - 1] + 1) && ns.length > 1) return `B${ns[0]}–B${ns[ns.length - 1]}`;
    return ns.map(n => `B${n}`).join(', ');
}

// Shows saved before channels had devices at locations and links between
// them. Each link becomes a channel on the fiber it was on, its ends named
// after the devices, the A end turned to face the fiber's A end.
export function migrateToChannels(project) {
    const p = project;
    if (!p || Array.isArray(p.channels) || !Array.isArray(p.links)) return false;
    const devices = p.devices || [];
    const cables = p.cables || [];
    const dev = id => devices.find(d => d.id === id) || {};
    const placed = p.placed || {};
    p.channels = p.links.map(l => {
        const da = dev(l.aDevice), db = dev(l.bDevice);
        const was = (l.lock && l.lock.cableId ? l.lock : placed[l.id]) || {};
        const c = cables.find(x => x.id === (was.cableId || l.cableId))
            || cables.find(x => (x.fromLoc === da.locationId && x.toLoc === db.locationId) || (x.fromLoc === db.locationId && x.toLoc === da.locationId));
        const flip = c && c.fromLoc !== da.locationId && c.toLoc === da.locationId;
        const flow = flip && l.flow === 'a2b' ? 'b2a' : flip && l.flow === 'b2a' ? 'a2b' : l.flow;
        const typeMap = { sfp: 'sfp', 'sfp-bidi': 'sfp-bidi', qsfp: 'qsfp', switch: 'network', 'media-converter': 'network',
            sdi: 'sdi', 'sdi-transceiver': 'sdi-trx', camera: 'camera', ccu: 'camera', audio: 'dante', intercom: 'intercom',
            'led-processor': 'led', kvm: 'kvm' };
        return {
            id: l.id, name: l.name || '', type: typeMap[da.type] || 'other', strands: l.strands || 2, flow: flow || 'duplex',
            cableId: c ? c.id : '',
            aName: (flip ? db : da).name || '', aPort: flip ? l.bPort || '' : l.aPort || '',
            bName: (flip ? da : db).name || '', bPort: flip ? l.aPort || '' : l.bPort || '',
            assigned: (was.strands || []).map(Number),
        };
    });
    delete p.links; delete p.devices; delete p.placed;
    return true;
}

// The two ends of a link as a cable end sees them: which link end sits at
// the cable's A (fromLoc) end.
export function linkEndAtCableEnd(assignment, cableEnd) {
    const atA = !assignment.reversed;
    return (cableEnd === 'a') === atA ? 'a' : 'b';
}

// Patch notes typed in Patch mode: the input signal sits at the sending end
// (the A end of a duplex or BiDi channel), the output destination at the other.
export const inputEnd = link => (link.flow === 'b2a' ? 'b' : 'a');
export const patchSignal = (link, end) => (end === inputEnd(link) ? link.patchIn : link.patchOut) || '';

// Patched is kept per channel end (patchedA / patchedB), so someone at each
// end of a fiber can check off their own side. An older single 'patched'
// counts for both ends.
export const patchKey = end => (end === 'a' ? 'patchedA' : 'patchedB');
export const endPatched = (ch, end) => !!(ch[patchKey(end)] || ch.patched);
export const patchedBy = (ch, end) => (endPatched(ch, end) && ch[`${patchKey(end)}By`]) || '';
export function applyPatch(ch, body) {
    if (ch.patched) { ch.patchedA = true; ch.patchedB = true; delete ch.patched; }
    // who marked each end patched (body.by: the signed-in name), kept beside the tick
    for (const k of ['patchedA', 'patchedB']) if (k in body) {
        if (body[k]) { if (!ch[k] && body.by) ch[`${k}By`] = String(body.by).slice(0, 40); ch[k] = true; }
        else { delete ch[k]; delete ch[`${k}By`]; }
    }
    for (const k of ['patchIn', 'patchOut']) {
        if (!(k in body)) continue;
        const v = String(body[k] ?? '').slice(0, 200);
        if (v.trim()) ch[k] = v; else delete ch[k];
    }
    // the port on this end's device, typed on the sheet or in patch mode
    for (const k of ['aPort', 'bPort']) if (k in body) ch[k] = String(body[k] ?? '').trim().slice(0, 60);
    return ch;
}

// Every patch in sheet order: by fiber, then by first strand.
export function patchOrder(project, result) {
    const order = new Map((project.cables || []).map((c, i) => [c.id, i]));
    return (project.channels || []).filter(ch => result.assignments[ch.id]).sort((x, y) => {
        const a = result.assignments[x.id], b = result.assignments[y.id];
        return (order.get(a.cableId) ?? 0) - (order.get(b.cableId) ?? 0) || Math.min(...a.strands) - Math.min(...b.strands);
    });
}

export function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, ch => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

export function emptyProject(name) {
    return {
        app: 'open-eic', schema: 1,
        name: name || 'Untitled show', venue: '', date: '',
        locations: [], cables: [], channels: [],
    };
}

// "blue", "orange": a strand's colour as words.
export function strandColorWords(n, c) {
    const num = parseInt(n, 10);
    if (!Number.isFinite(num) || num < 1 || (c && c.labels === 'numbers')) return '';
    const color = FIBER_COLORS[(num - 1) % 12][0].toLowerCase();
    if (c && c.subunits) return `${FIBER_COLORS[(Math.ceil(num / 12) - 1) % 12][0].toLowerCase()} unit, ${color}`;
    return color;
}

// Paperwork calls a camera unit a SHED, never a HUT ("HUT 3" reads "SHED 3").
// A product name such as MultiDyne HUT-CP is left as it is.
export function shedWord(s) {
    return String(s ?? '').replace(/\b(HUT|Hut|hut)(S|s)?\b(?!-)/g, (m, w, pl) =>
        (w === 'HUT' ? 'SHED' : w === 'Hut' ? 'Shed' : 'shed') + (pl ? (w === 'HUT' ? 'S' : 's') : ''));
}

// Paper the sheets print on: the sizes LED Raster Designer's binder offers.
// As there, type keeps its size on paper whatever the sheet, so a bigger
// sheet holds more: more strand rows to a diagram sheet (whole dozens) and
// more fibers to a page. Letter is what Open EIC has always printed.
export const SHEET_SIZES = {
    letter:  { name: 'Letter 11 × 8.5',  w: 11,    h: 8.5 },
    tabloid: { name: 'Tabloid 17 × 11',  w: 17,    h: 11 },
    archc:   { name: 'ARCH C 24 × 18',   w: 24,    h: 18 },
    archd:   { name: 'ARCH D 36 × 24',   w: 36,    h: 24 },
    a4:      { name: 'A4 11.69 × 8.27',  w: 11.69, h: 8.27 },
    a3:      { name: 'A3 16.54 × 11.69', w: 16.54, h: 11.69 },
};
export function sheetOf(project) {
    const key = SHEET_SIZES[project && project.sheetSize] ? project.sheetSize : 'letter';
    const z = SHEET_SIZES[key], tall = Math.max(1, z.h / 8.5);
    // a Letter sheet holds 24 strand rows; a taller sheet holds more, in dozens
    return { key, ...z, k: 11 / z.w, tall, per: Math.max(24, Math.floor(24 * tall / 12) * 12), cap: tall };
}
