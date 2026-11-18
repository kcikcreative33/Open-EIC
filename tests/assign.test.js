import test from 'node:test';
import assert from 'node:assert/strict';
import { strandName, autoAssign, strandRole, strandsAtEnd, pickStrands, linkEndAtCableEnd } from '../public/shared.js';

const base = () => ({
    locations: [{ id: 'shed', name: 'Shed' }, { id: 'truck', name: 'Truck' }, { id: 'foh', name: 'FOH' }],
    cables: [{ id: 'c1', name: 'TAC A', kind: 'tac', strands: 12, mode: 'SM', fromLoc: 'shed', toLoc: 'truck', bad: [] }],
    devices: [
        { id: 'a1', name: 'CCU 1', locationId: 'shed' }, { id: 'b1', name: 'Base 1', locationId: 'truck' },
        { id: 'a2', name: 'CCU 2', locationId: 'shed' }, { id: 'b2', name: 'Base 2', locationId: 'truck' },
        { id: 'f1', name: 'FOH sw', locationId: 'foh' },
    ],
    links: [
        { id: 'l1', name: 'Cam 1', aDevice: 'a1', bDevice: 'b1', strands: 2, flow: 'duplex' },
        { id: 'l2', name: 'Cam 2', aDevice: 'a2', bDevice: 'b2', strands: 2, flow: 'duplex' },
    ],
});

test('TIA-598 names, tracers past 12', () => {
    assert.equal(strandName(1), '1 Blue');
    assert.equal(strandName(12), '12 Aqua');
    assert.equal(strandName(14), '14 Orange/Black');
    assert.equal(strandName(20), '20 Black/White');
    assert.equal(strandName(26), '26 Orange/Black x2');
    assert.equal(strandName(14, { subunits: true }), 'Orange unit · 2 Orange');
    assert.equal(strandName(7, { labels: 'numbers' }), '7');
});

test('duplex pairs go 1/2, 3/4 in list order', () => {
    const r = autoAssign(base());
    assert.deepEqual(r.assignments.l1.strands, [1, 2]);
    assert.deepEqual(r.assignments.l2.strands, [3, 4]);
    assert.equal(r.problems.length, 0);
});

test('bad strands are never used and pairs stay aligned', () => {
    const p = base(); p.cables[0].bad = [2];
    const r = autoAssign(p);
    assert.deepEqual(r.assignments.l1.strands, [3, 4]);
    assert.deepEqual(r.assignments.l2.strands, [5, 6]);
});

test('a pair flips between its ends', () => {
    const link = { strands: 2, flow: 'duplex' };
    assert.equal(strandRole(link, 0, 'a'), 'TX'); assert.equal(strandRole(link, 1, 'a'), 'RX');
    assert.equal(strandRole(link, 0, 'b'), 'RX'); assert.equal(strandRole(link, 1, 'b'), 'TX');
    assert.deepEqual(strandsAtEnd(link, [1, 2], 'b').map(x => x.strand), [2, 1]);
    const quad = { strands: 4, flow: 'duplex' };
    assert.deepEqual([0, 1, 2, 3].map(i => strandRole(quad, i, 'b')), ['RX 1', 'TX 1', 'RX 2', 'TX 2']);
});

test('reversed cable orientation is tracked', () => {
    const p = base(); p.cables[0].fromLoc = 'truck'; p.cables[0].toLoc = 'shed';
    const r = autoAssign(p);
    assert.equal(r.assignments.l1.reversed, true);
    assert.equal(linkEndAtCableEnd(r.assignments.l1, 'a'), 'b');
});

test('locks hold, and a lock on a bad strand gives way', () => {
    const p = base(); p.links[1].lock = { cableId: 'c1', strands: [9, 10] };
    let r = autoAssign(p);
    assert.deepEqual(r.assignments.l2.strands, [9, 10]);
    assert.deepEqual(r.assignments.l1.strands, [1, 2]);
    p.cables[0].bad = [9];
    r = autoAssign(p);
    assert.deepEqual(r.assignments.l2.strands, [3, 4]);
    assert.ok(r.problems.some(x => x.linkId === 'l2' && x.level === 'warn'));
});

test('no cable and full cable are reported', () => {
    const p = base();
    p.links.push({ id: 'l3', aDevice: 'f1', bDevice: 'b1', strands: 2 });
    p.cables[0].strands = 2;
    const r = autoAssign(p);
    assert.match(r.problems.find(x => x.linkId === 'l3').msg, /No fiber runs between FOH and Truck/);
    assert.match(r.problems.find(x => x.linkId === 'l2').msg, /Not enough good strands/);
});

test('single-mode device skips multimode cable', () => {
    const p = base();
    p.cables[0].mode = 'MM';
    p.cables.push({ id: 'c2', name: 'TAC B', strands: 4, mode: 'SM', fromLoc: 'shed', toLoc: 'truck' });
    p.devices[0].mode = 'SM';
    const r = autoAssign(p);
    assert.equal(r.assignments.l1.cableId, 'c2');
    assert.equal(r.assignments.l2.cableId, 'c1');
});

test('falls back to split strands, flagged', () => {
    const pick = pickStrands(6, 2, new Set([2, 3, 6]));
    assert.deepEqual(pick.strands, [4, 5]);
    const split = pickStrands(6, 2, new Set([2, 3, 5]));
    assert.equal(split.split, true);
    assert.deepEqual(split.strands, [1, 4]);
});

test('placed links stay put when an earlier strand goes bad', () => {
    const p = base();
    let r = autoAssign(p);
    p.placed = Object.fromEntries(Object.entries(r.assignments).map(([k, v]) => [k, { cableId: v.cableId, strands: v.strands }]));
    p.cables[0].bad = [1];
    r = autoAssign(p);
    assert.deepEqual(r.assignments.l2.strands, [3, 4]);
    assert.deepEqual(r.assignments.l1.strands, [5, 6]);
});
