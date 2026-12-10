import test from 'node:test';
import assert from 'node:assert/strict';
import { autoAssign } from '../public/shared.js';
import { builtinLibrary, placeDevice, planApply, applyPlan, deviceStrands, mirrorName, numberingOrder, rangeText } from '../public/devices.js';

const lib = builtinLibrary();
const shedDev = lib.find(d => d.id === 'cv-shed');
const show = (cables) => ({
    locations: [{ id: 'shed', name: 'Shed' }, { id: 'truck', name: 'Truck' }],
    cables, channels: [],
});
const tac = (id, strands, extra = {}) => ({ id, name: `TAC ${strands}`, kind: 'tac', strands, mode: 'SM', fromLoc: 'shed', toLoc: 'truck', connA: 'ST', bad: [], ...extra });

test('the CV Shed takes 18 strands', () => {
    assert.equal(deviceStrands(shedDev), 18);
    assert.ok(shedDev.ports.every(p => p.connector === 'ST'));
});

test('CV Shed on a 24: TX first, then RX, BiDi, then HUT pairs on odd strands', () => {
    const p = show([tac('c', 24)]);
    const r = placeDevice(shedDev, { name: 'CV Shed 1', locId: 'shed', farLocId: 'truck', farName: 'Truck' });
    const plan = planApply(p, [r], ['c']);
    assert.ok(plan.fits);
    const at = name => plan.rows.find(x => x.port.name === name).strands;
    assert.deepEqual([1, 2, 3, 4].map(n => at(`SDI TX ${n}`)), [[1], [2], [3], [4]]);
    assert.deepEqual([1, 2, 3, 4].map(n => at(`SDI RX ${n}`)), [[5], [6], [7], [8]]);
    assert.deepEqual(['Network A', 'Network B', 'Audio A', 'Audio B'].map(at), [[9], [10], [11], [12]]);
    assert.deepEqual([1, 2, 3].map(n => at(`HUT ${n}`)), [[13, 14], [15, 16], [17, 18]]);
});

test('applied channels keep their strands through auto-assign; TX runs out of the rack', () => {
    const p = show([tac('c', 24)]);
    const r = placeDevice(shedDev, { name: 'CV Shed 1', locId: 'shed', farLocId: 'truck', farName: 'Truck' });
    applyPlan(p, planApply(p, [r], ['c']));
    assert.equal(p.channels.length, 15);
    const res = autoAssign(p);
    assert.equal(res.problems.length, 0);
    const tx = p.channels.find(ch => ch.name === 'CV Shed 1 SDI TX 1');
    assert.equal(tx.flow, 'a2b');
    assert.equal(tx.aName, 'CV Shed 1');
    assert.equal(tx.bName, 'Truck');
    assert.equal(tx.bPort, 'SDI RX 1');
    const net = p.channels.find(ch => ch.name === 'CV Shed 1 Network A');
    assert.equal(net.aPort, 'Network A (LC → ST)');
    assert.equal(net.flow, 'bidi');
});

test('a shed at the far end of the fiber still sends on its TX', () => {
    const p = show([tac('c', 24, { fromLoc: 'truck', toLoc: 'shed' })]);
    const r = placeDevice(shedDev, { name: 'Shed', locId: 'shed', farLocId: 'truck', farName: 'Truck' });
    applyPlan(p, planApply(p, [r], ['c']));
    const tx = p.channels.find(ch => ch.name === 'Shed SDI TX 1');
    assert.equal(tx.flow, 'b2a');
    assert.equal(tx.bName, 'Shed');
});

test('a fiber that is too small is flagged short, and a second fiber takes the rest', () => {
    const p = show([tac('a', 12), tac('b', 12)]);
    const r = placeDevice(shedDev, { name: 'Shed', locId: 'shed', farLocId: 'truck', farName: 'Truck' });
    const one = planApply(p, [r], ['a']);
    assert.equal(one.fits, false);
    assert.equal(one.short, 6);
    const two = planApply(p, [r], ['a', 'b']);
    assert.ok(two.fits);
    assert.ok(two.split);
    assert.deepEqual(two.rows.filter(x => x.cableId === 'b').map(x => x.strands), [[1, 2], [3, 4], [5, 6]]);
});

test('bad and used strands are skipped, a second device starts on a fresh pair', () => {
    const p = show([tac('c', 24, { bad: [3] })]);
    const bidi = lib.find(d => d.id === 'bidi-sfp');
    const r1 = placeDevice(bidi, { name: 'SFP 1', locId: 'shed', farLocId: 'truck' });
    const r2 = placeDevice(lib.find(d => d.id === 'multidyne-hut'), { name: 'HUT', locId: 'shed', farLocId: 'truck' });
    const plan = planApply(p, [r1, r2], ['c']);
    assert.deepEqual(plan.rows.map(x => x.strands), [[1], [5, 6]]);
    applyPlan(p, plan);
    const r3 = placeDevice(bidi, { name: 'SFP 2', locId: 'shed', farLocId: 'truck' });
    assert.deepEqual(planApply(p, [r3], ['c']).rows[0].strands, [2]);
});

test('re-applying a device replaces its channels instead of adding more', () => {
    const p = show([tac('c', 24)]);
    const r = placeDevice(shedDev, { name: 'Shed', locId: 'shed', farLocId: 'truck' });
    applyPlan(p, planApply(p, [r], ['c']));
    applyPlan(p, planApply(p, [r], ['c']));
    assert.equal(p.channels.length, 15);
    assert.equal(rangeText(p.channels.flatMap(ch => ch.assigned)), '1–18');
});

test('names mirror and ports order TX, RX, BiDi, duplex', () => {
    assert.equal(mirrorName('SDI TX 3'), 'SDI RX 3');
    assert.equal(mirrorName('Network A'), 'Network A');
    assert.deepEqual(numberingOrder([{ dir: 'duplex' }, { dir: 'rx' }, { dir: 'tx' }]).map(x => x.dir), ['tx', 'rx', 'duplex']);
});
