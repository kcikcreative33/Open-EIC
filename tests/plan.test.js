import test from 'node:test';
import assert from 'node:assert/strict';
import { autoAssign } from '../public/shared.js';
import { planModel, ZONE_W } from '../public/plan.js';

const show = () => ({
    locations: [{ id: 'shed', name: 'Shed' }, { id: 'truck', name: 'Truck' }, { id: 'foh', name: 'FOH' }],
    cables: [
        { id: 'c1', name: 'Shed ⇄ Truck', kind: 'tac', strands: 12, fromLoc: 'shed', toLoc: 'truck', bad: [] },
        { id: 'c2', name: 'Truck ⇄ FOH', kind: 'tac', strands: 4, fromLoc: 'truck', toLoc: 'foh', bad: [] },
    ],
    channels: [
        { id: 'k1', name: 'Cam 1', type: 'camera', strands: 2, flow: 'duplex', cableId: 'c1', aName: 'Shed HUT', aPort: 'A1', bName: 'Truck CCU', bPort: 'IN 1' },
        { id: 'k2', name: 'Prog', type: 'sdi', strands: 1, flow: 'a2b', cableId: 'c2', aName: 'Truck CCU', aPort: 'OUT 1', bName: 'FOH Mon', bPort: 'IN' },
    ],
});

test('plan: devices stand in the zone of their end, wires land on the strands', () => {
    const p = show(), result = autoAssign(p);
    const m = planModel(p, result);
    assert.equal(m.locs.length, 3);
    const names = m.nodes.map(n => `${n.loc}:${n.name}`).sort();
    assert.deepEqual(names, ['foh:FOH Mon', 'shed:Shed HUT', 'truck:Truck CCU']);
    const ccu = m.nodes.find(n => n.name === 'Truck CCU');
    assert.equal(ccu.ports.length, 2);           // IN 1 and OUT 1 share one node
    assert.equal(m.fibers.length, 2);
    assert.equal(m.wires.length, 6);             // a duplex pair is 2 wires at each of its 2 ends, the single strand 1 at each
});

test('plan: a port faces the side its far end is on', () => {
    const p = show(), m = planModel(p, autoAssign(p));
    const shed = m.ports.find(x => x.loc === 'shed');
    assert.equal(shed.side, 'r');
    const foh = m.ports.find(x => x.loc === 'foh');
    assert.equal(foh.side, 'l');
});

test('plan: a dragged node keeps its position; a channel with no fiber is counted, not drawn', () => {
    const p = show(); p.channels.push({ id: 'k3', name: 'Loose', type: 'sdi', strands: 1, aName: 'X', bName: 'Y' });
    const m = planModel(p, autoAssign(p), { 'shed|Shed HUT': { x: 7, y: 9 } });
    const n = m.nodes.find(x => x.name === 'Shed HUT');
    assert.deepEqual([n.x, n.y], [7, 9]);
    assert.equal(m.unplaced, 1);
    assert.ok(m.width >= 3 * ZONE_W);
});

test('plan: a fiber box shows the strands in use (and bad ones), the rest as spare; open shows all', () => {
    const p = show(); p.cables[0].strands = 24; p.cables[0].bad = [9];
    const r = autoAssign(p);
    const m = planModel(p, r);
    const f = m.fibers.find(x => x.cable.id === 'c1');
    assert.deepEqual(f.shown, [1, 2, 9]);          // the duplex pair on 1-2, strand 9 is bad
    assert.equal(f.spare, 21);
    const all = planModel(p, r, {}, new Set(['c1'])).fibers.find(x => x.cable.id === 'c1');
    assert.equal(all.shown.length, 24);
    // a wire lands on the edge of the fiber box at the strand's dot
    const w = m.wires.find(x => x.port.ch.id === 'k1' && x.end === 'a');
    assert.equal(w.x2, f.x);
});

test('plan: a dragged fiber keeps its position', () => {
    const p = show();
    const m = planModel(p, autoAssign(p), { 'fiber:c2': { x: 55, y: 66 } });
    const f = m.fibers.find(x => x.cable.id === 'c2');
    assert.deepEqual([f.x, f.y], [55, 66]);
});
