import test from 'node:test';
import assert from 'node:assert/strict';
import { strandName, autoAssign, strandRole, strandsAtEnd, pickStrands, migrateToChannels } from '../public/shared.js';

const base = () => ({
    locations: [{ id: 'shed', name: 'Shed' }, { id: 'truck', name: 'Truck' }],
    cables: [
        { id: 'c1', name: 'TAC A', kind: 'tac', strands: 12, mode: 'SM', fromLoc: 'shed', toLoc: 'truck', bad: [] },
        { id: 'c2', name: 'TAC B', kind: 'tac', strands: 4, mode: 'SM', fromLoc: 'shed', toLoc: 'truck', bad: [] },
    ],
    channels: [
        { id: 'k1', name: 'Cam 1', type: 'camera', strands: 2, flow: 'duplex', cableId: 'c1' },
        { id: 'k2', name: 'Cam 2', type: 'camera', strands: 2, flow: 'duplex', cableId: 'c1' },
    ],
});
const keep = (p, r) => p.channels.forEach(ch => { ch.assigned = r.assignments[ch.id] ? r.assignments[ch.id].strands : []; });

test('TIA-598 names; past 12 the colours repeat with no tracer', () => {
    assert.equal(strandName(1), '1 Blue');
    assert.equal(strandName(12), '12 Aqua');
    assert.equal(strandName(14), '14 Orange');
    assert.equal(strandName(20), '20 Black');
    assert.equal(strandName(26), '26 Orange');
    assert.equal(strandName(14, { subunits: true }), 'Orange unit · 2 Orange');
    assert.equal(strandName(7, { labels: 'numbers' }), '7');
});

test('a new channel takes the first free strands on its own fiber', () => {
    const p = base();
    let r = autoAssign(p);
    assert.deepEqual(r.assignments.k1.strands, [1, 2]);
    assert.deepEqual(r.assignments.k2.strands, [3, 4]);
    keep(p, r);
    p.channels.push({ id: 'k3', strands: 1, flow: 'a2b', cableId: 'c2' });
    r = autoAssign(p);
    assert.equal(r.assignments.k3.cableId, 'c2');
    assert.deepEqual(r.assignments.k3.strands, [1]);
});

test('channels keep their strands; removing one leaves a gap the next fills', () => {
    const p = base();
    let r = autoAssign(p); keep(p, r);
    p.channels.shift();
    p.channels.push({ id: 'k3', strands: 2, flow: 'duplex', cableId: 'c1' });
    r = autoAssign(p);
    assert.deepEqual(r.assignments.k2.strands, [3, 4]);
    assert.deepEqual(r.assignments.k3.strands, [1, 2]);
});

test('a strand going bad moves only the channel on it', () => {
    const p = base();
    let r = autoAssign(p); keep(p, r);
    p.cables[0].bad = [1];
    r = autoAssign(p);
    assert.deepEqual(r.assignments.k2.strands, [3, 4]);
    assert.deepEqual(r.assignments.k1.strands, [5, 2], 'only the bad strand is replaced');
    assert.ok(r.assignments.k1.moved);
    assert.ok(r.problems.some(x => x.linkId === 'k1' && x.level === 'warn'));
});

test('swapped strands (as a drag does) hold', () => {
    const p = base();
    let r = autoAssign(p); keep(p, r);
    [p.channels[0].assigned, p.channels[1].assigned] = [p.channels[1].assigned, p.channels[0].assigned];
    r = autoAssign(p);
    assert.deepEqual(r.assignments.k1.strands, [3, 4]);
    assert.deepEqual(r.assignments.k2.strands, [1, 2]);
});

test('a full fiber or a missing fiber is reported', () => {
    const p = base();
    p.channels.push({ id: 'k3', strands: 8, cableId: 'c2' }, { id: 'k4', strands: 2, cableId: '' });
    const r = autoAssign(p);
    assert.match(r.problems.find(x => x.linkId === 'k3').msg, /no 8 good strands left/);
    assert.match(r.problems.find(x => x.linkId === 'k4').msg, /Pick the fiber/);
});

test('a pair flips between its ends', () => {
    const link = { strands: 2, flow: 'duplex' };
    assert.equal(strandRole(link, 0, 'a'), 'TX'); assert.equal(strandRole(link, 1, 'a'), 'RX');
    assert.equal(strandRole(link, 0, 'b'), 'RX'); assert.equal(strandRole(link, 1, 'b'), 'TX');
    assert.deepEqual(strandsAtEnd(link, [1, 2], 'b').map(x => x.strand), [2, 1]);
    const quad = { strands: 4, flow: 'duplex' };
    assert.deepEqual([0, 1, 2, 3].map(i => strandRole(quad, i, 'b')), ['RX 1', 'TX 1', 'RX 2', 'TX 2']);
});

test('falls back to split strands, flagged', () => {
    assert.deepEqual(pickStrands(6, 2, new Set([2, 3, 6])).strands, [4, 5]);
    const split = pickStrands(6, 2, new Set([2, 3, 5]));
    assert.equal(split.split, true);
    assert.deepEqual(split.strands, [1, 4]);
});

test('old shows (devices + links) become channels facing their fiber', () => {
    const p = {
        locations: [{ id: 'shed' }, { id: 'truck' }],
        cables: [{ id: 'c1', strands: 12, fromLoc: 'shed', toLoc: 'truck' }],
        devices: [{ id: 'd1', name: 'Router', type: 'sdi', locationId: 'truck' }, { id: 'd2', name: 'Monitor', type: 'sdi', locationId: 'shed' }],
        links: [{ id: 'l1', name: 'PGM', aDevice: 'd1', aPort: 'Out', bDevice: 'd2', bPort: 'In', strands: 1, flow: 'a2b' }],
        placed: { l1: { cableId: 'c1', strands: [3] } },
    };
    assert.equal(migrateToChannels(p), true);
    const ch = p.channels[0];
    assert.deepEqual([ch.aName, ch.aPort, ch.bName, ch.bPort, ch.flow, ch.cableId], ['Monitor', 'In', 'Router', 'Out', 'b2a', 'c1']);
    assert.deepEqual(ch.assigned, [3]);
    assert.equal(p.links, undefined);
    assert.equal(migrateToChannels(p), false);
});

test('camera HUT fibers run straight through: A to A, B to B', async () => {
    const { strandRole, strandsAtEnd } = await import('../public/shared.js');
    for (const flow of ['straight', 'duplex']) {   // 'duplex' = a camera saved by an older version
        const cam = { type: 'camera', strands: 2, flow };
        assert.deepEqual([0, 1].map(i => strandRole(cam, i, 'a')), ['A', 'B']);
        assert.deepEqual([0, 1].map(i => strandRole(cam, i, 'b')), ['A', 'B']);
        assert.deepEqual(strandsAtEnd(cam, [3, 4], 'b').map(r => r.strand), [3, 4]);
    }
    const sfp = { type: 'sfp', strands: 2, flow: 'duplex' };
    assert.deepEqual([0, 1].map(i => strandRole(sfp, i, 'b')), ['RX', 'TX']);
});

test('barrels: a line runs on through a barrel, each strand meeting the one that carries it on', async () => {
    const { autoAssign, throughEnd } = await import('../public/shared.js');
    const p = {
        locations: [{ id: 'foh', name: 'FOH' }, { id: 'truck', name: 'Truck' }, { id: 'sr', name: 'SR' }],
        cables: [
            { id: 'c1', name: 'TAC 12 FOH', kind: 'tac', strands: 12, connA: 'ST', fromLoc: 'foh', toLoc: 'truck', bad: [] },
            { id: 'c2', name: 'TAC24 Red', kind: 'tac', strands: 24, connA: 'LC', fromLoc: 'truck', toLoc: 'sr', bad: [] },
        ],
        channels: [
            { id: 'x', name: 'SDI', type: 'sdi', strands: 1, flow: 'a2b', cableId: 'c1', aName: 'FOH sw', bName: 'TRUCK', bPort: 'RX 1', bBarrel: 'ST', bConv: 'LC' },
            { id: 'k1', name: 'LED', type: 'led', strands: 2, flow: 'duplex', cableId: 'c1', aName: 'MX40', aPort: 'OPT 1', bJoin: 'k2' },
            { id: 'k2', name: 'LED SR', type: 'led', strands: 2, flow: 'duplex', cableId: 'c2', aJoin: 'k1', bName: 'CVT4k', bPort: 'OPT 1' },
        ],
    };
    const r = autoAssign(p);
    const truck = r.barrels.byLoc.get('truck');
    assert.deepEqual(truck.map(b => [b.n, b.kind, b.strand, b.strand2 ?? null, b.type]),
        [['B1', 'end', 1, null, 'ST–ST'], ['B2', 'join', 3, 1, 'ST–LC hybrid'], ['B3', 'join', 4, 2, 'ST–LC hybrid']]);
    assert.equal(r.barrels.at('k2', 'a').length, 2);
    const far = throughEnd(p, r, p.channels[1], 'b');
    assert.equal(far.ch.id, 'k2'); assert.equal(far.le, 'b');
    assert.deepEqual(r.problems, []);
    p.channels.splice(2, 1);
    assert.match(autoAssign(p).problems[0].msg, /gone/);
});
