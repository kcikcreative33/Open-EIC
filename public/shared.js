// Open Fiber Planner - the rules both the editor and the phone view share:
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
// repeat with a black tracer ("14 Orange/Black"; Black takes a white one,
// "20 Black/White"), then a double tracer ("26 Orange/Black x2") and on.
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
    const tier = Math.floor((num - 1) / 12);
    if (tier === 0) return `${num} ${color}`;
    const tracer = color === 'Black' ? 'White' : 'Black';
    return `${num} ${color}/${tracer}` + (tier > 1 ? ` x${tier}` : '');
}

// The swatch a strand wears: its colour, and the tracer stripe past 12.
export function strandSwatch(n, cable) {
    const c = cable || {};
    const num = parseInt(n, 10);
    if (!Number.isFinite(num) || num < 1) return { base: '#777777', tracer: null };
    const [name, base] = FIBER_COLORS[(num - 1) % 12];
    const tier = Math.floor((num - 1) / 12);
    if (c.subunits || tier === 0) return { base, tracer: null };
    return { base, tracer: name === 'Black' ? '#F5F5F5' : '#1A1A1A' };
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
// `strands` is the fibers one link of this kind takes, `flow` how they run.
export const DEVICE_TYPES = [
    { id: 'sfp', label: 'SFP / SFP+ (duplex)', strands: 2, flow: 'duplex' },
    { id: 'sfp-bidi', label: 'BiDi SFP (single strand)', strands: 1, flow: 'bidi' },
    { id: 'qsfp', label: 'QSFP SR4 / PSM4 (MPO)', strands: 8, flow: 'duplex' },
    { id: 'switch', label: 'Network switch', strands: 2, flow: 'duplex' },
    { id: 'media-converter', label: 'Media converter', strands: 2, flow: 'duplex' },
    { id: 'sdi', label: 'BNC / SDI fiber converter', strands: 1, flow: 'a2b' },
    { id: 'sdi-transceiver', label: 'BNC / SDI transceiver (TX + RX)', strands: 2, flow: 'duplex' },
    { id: 'camera', label: 'Camera', strands: 2, flow: 'duplex' },
    { id: 'ccu', label: 'CCU / base station', strands: 2, flow: 'duplex' },
    { id: 'audio', label: 'Audio converter (Dante / MADI / AES)', strands: 2, flow: 'duplex' },
    { id: 'intercom', label: 'Intercom', strands: 2, flow: 'duplex' },
    { id: 'led-processor', label: 'LED processor', strands: 2, flow: 'duplex' },
    { id: 'kvm', label: 'KVM extender', strands: 2, flow: 'duplex' },
    { id: 'router', label: 'Video router / frame', strands: 2, flow: 'duplex' },
    { id: 'patch-panel', label: 'Patch panel / breakout box', strands: 2, flow: 'duplex' },
    { id: 'other', label: 'Other', strands: 2, flow: 'duplex' },
];

export const FLOWS = {
    duplex: 'Duplex pairs (TX/RX flip ends)',
    a2b: 'One way, A end sends',
    b2a: 'One way, B end sends',
    bidi: 'BiDi (both ways on each strand)',
};

export const kindOf = id => CABLE_KINDS.find(k => k.id === id) || CABLE_KINDS[CABLE_KINDS.length - 1];
export const deviceTypeOf = id => DEVICE_TYPES.find(t => t.id === id) || DEVICE_TYPES[DEVICE_TYPES.length - 1];

export function lengthText(c) {
    const v = Number(c && c.length);
    if (!v) return '';
    return c.unit === 'm' ? `${v} m` : `${v}'`;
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
    const flow = link.flow || (n === 1 ? 'a2b' : 'duplex');
    if (flow === 'bidi') return n > 1 ? `BiDi ${i + 1}` : 'BiDi';
    if (flow === 'a2b' || flow === 'b2a') {
        const sends = (flow === 'a2b') === (end === 'a');
        return (sends ? 'TX' : 'RX') + (n > 1 ? ` ${i + 1}` : '');
    }
    const pair = Math.floor(i / 2) + 1;
    const odd = i % 2 === 0;
    if (n % 2 === 1 && i === n - 1) return 'Spare';
    const tx = odd === (end === 'a');
    return (tx ? 'TX' : 'RX') + (n > 2 ? ` ${pair}` : '');
}

// The strands of a link at one end, transmit first within each pair - so
// the far end lists "2 Orange, 1 Blue".
export function strandsAtEnd(link, strands, end) {
    const rows = strands.map((s, i) => ({ strand: s, i, role: strandRole(link, i, end) }));
    const flow = link.flow || 'duplex';
    if (flow !== 'duplex') return rows;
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

function connects(c, la, lb) {
    return (c.fromLoc === la && c.toLoc === lb) || (c.fromLoc === lb && c.toLoc === la);
}

// Works out every link's strands. A locked link keeps its strands unless
// one went bad or vanished; a link already placed (project.placed) stays
// put while it can; the rest fill in list order (the order the patch sheet
// reads). Returns { assignments, problems, usage }.
//   assignments[linkId] = { cableId, strands:[...], reversed, split, locked }
//     reversed: the link's A end sits at the cable's B end (toLoc).
//   usage[cableId][strand] = linkId
export function autoAssign(project) {
    const p = project || {};
    const cables = p.cables || [];
    const links = p.links || [];
    const devices = p.devices || [];
    const locations = p.locations || [];
    const locName = id => (locations.find(l => l.id === id) || {}).name || '?';
    const dev = id => devices.find(d => d.id === id);
    const usage = {};
    cables.forEach(c => { usage[c.id] = {}; });
    const assignments = {};
    const problems = [];
    const unavailable = c => {
        const s = new Set((c.bad || []).map(Number));
        Object.keys(usage[c.id]).forEach(k => s.add(Number(k)));
        return s;
    };
    const take = (link, c, strands, la, split, locked) => {
        strands.forEach(s => { usage[c.id][s] = link.id; });
        assignments[link.id] = { cableId: c.id, strands, reversed: c.fromLoc !== la, split: !!split, locked: !!locked };
    };

    const ends = link => {
        const da = dev(link.aDevice), db = dev(link.bDevice);
        if (!da || !db) return { msg: 'Pick a device at both ends.' };
        const la = da.locationId, lb = db.locationId;
        if (!la || !lb) return { msg: 'Both devices need a location.' };
        if (la === lb) return { msg: `Both ends are at ${locName(la)}.` };
        return { da, db, la, lb };
    };

    // Locked links first, so nothing else lands on their strands. A lock
    // that no longer holds falls back to auto in its list position.
    for (const link of links.filter(l => l.lock)) {
        const e = ends(link);
        if (e.msg) continue;
        const n = Math.max(1, parseInt(link.strands, 10) || 1);
        const c = cables.find(x => x.id === link.lock.cableId);
        const want = (link.lock.strands || []).map(Number);
        const busy = c ? unavailable(c) : null;
        const ok = c && connects(c, e.la, e.lb) && want.length === n
            && want.every(s => s >= 1 && s <= c.strands && !busy.has(s));
        if (ok) take(link, c, want, e.la, false, true);
        else problems.push({ linkId: link.id, level: 'warn', msg: 'Its locked strands are bad, taken or gone, so it was re-assigned.' });
    }

    // Then every link that was already placed keeps its strands while they
    // are still good, free and on a fitting cable - so marking one strand
    // bad moves only the link on it, not the whole sheet.
    const placed = p.placed || {};
    for (const link of links) {
        const was = placed[link.id];
        if (assignments[link.id] || link.lock || !was) continue;
        const e = ends(link);
        if (e.msg) continue;
        const n = Math.max(1, parseInt(link.strands, 10) || 1);
        const c = cables.find(x => x.id === was.cableId);
        const want = (was.strands || []).map(Number);
        const needMode = e.da.mode || e.db.mode || '';
        const busy = c ? unavailable(c) : null;
        const ok = c && connects(c, e.la, e.lb) && want.length === n
            && (!link.cableId || link.cableId === c.id) && (!needMode || c.mode === needMode)
            && want.every(s => s >= 1 && s <= c.strands && !busy.has(s));
        if (ok) take(link, c, want, e.la, false, false);
    }

    for (const link of links) {
        if (assignments[link.id]) continue;
        const n = Math.max(1, parseInt(link.strands, 10) || 1);
        const e = ends(link);
        if (e.msg) { problems.push({ linkId: link.id, msg: e.msg }); continue; }
        const { da, db, la, lb } = e;

        const needMode = da.mode || db.mode || '';
        let between = cables.filter(c => connects(c, la, lb));
        if (!between.length) {
            problems.push({ linkId: link.id, msg: `No fiber runs between ${locName(la)} and ${locName(lb)}.` });
            continue;
        }
        let fits = needMode ? between.filter(c => c.mode === needMode) : between;
        if (!fits.length) {
            problems.push({ linkId: link.id, msg: `No ${MODES[needMode] || needMode} fiber between ${locName(la)} and ${locName(lb)}.` });
            continue;
        }
        if (link.cableId) {
            const pref = fits.find(c => c.id === link.cableId);
            if (pref) fits = [pref, ...fits.filter(c => c !== pref)];
        }
        let done = false;
        for (const c of fits) {
            const pick = pickStrands(c.strands, n, unavailable(c));
            if (pick) { take(link, c, pick.strands, la, pick.split, false); done = true; break; }
        }
        if (!done) {
            problems.push({ linkId: link.id, msg: `Not enough good strands left between ${locName(la)} and ${locName(lb)} (needs ${n}).` });
        } else if (link.cableId && assignments[link.id].cableId !== link.cableId) {
            problems.push({ linkId: link.id, level: 'warn', msg: 'Its chosen cable was full or wrong, so it went on another.' });
        } else if (assignments[link.id].split) {
            problems.push({ linkId: link.id, level: 'warn', msg: 'Its strands are not side by side on the cable.' });
        }
    }
    return { assignments, problems, usage };
}

// The two ends of a link as a cable end sees them: which link end sits at
// the cable's A (fromLoc) end.
export function linkEndAtCableEnd(assignment, cableEnd) {
    const atA = !assignment.reversed;
    return (cableEnd === 'a') === atA ? 'a' : 'b';
}

export function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, ch => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

export function emptyProject(name) {
    return {
        app: 'open-fiber-planner', schema: 1,
        name: name || 'Untitled show', venue: '', date: '',
        locations: [], cables: [], devices: [], links: [],
    };
}
