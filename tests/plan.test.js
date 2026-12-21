import test from 'node:test';
import assert from 'node:assert/strict';
import { autoAssign, signalFits } from '../public/shared.js';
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
    const m = planModel(p, autoAssign(p), { 'shed|Shed HUT': { dx: 7, dy: 9 } });
    const n = m.nodes.find(x => x.name === 'Shed HUT'), z = m.locs.find(l => l.id === 'shed');
    assert.deepEqual([n.x, n.y], [z.x + 7, z.y + 9]);     // kept as an offset from its location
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

test('plan: a location can be moved and resized, and its devices go with it', () => {
    const p = show(), r = autoAssign(p);
    const before = planModel(p, r);
    const ccu0 = before.nodes.find(x => x.name === 'Truck CCU');
    const m = planModel(p, r, { 'loc:truck': { x: 700, y: 300, h: 500 } });
    const z = m.locs.find(l => l.id === 'truck'), ccu = m.nodes.find(x => x.name === 'Truck CCU');
    assert.deepEqual([z.x, z.y, z.h], [700, 300, 500]);
    assert.equal(planModel(p, r, { 'loc:truck': { w: 500 } }).locs.find(l => l.id === 'truck').w, 500);
    const z0 = before.locs.find(l => l.id === 'truck');
    assert.equal(ccu.x - z.x, ccu0.x - z0.x);              // same place inside it
    assert.equal(ccu.y - z.y, ccu0.y - z0.y);
    assert.ok(m.width > 1100);
    // an untouched location keeps its automatic height, which grows with its devices
    assert.ok(before.locs.every(l => l.auto && l.h >= 150));
});

test('plan: ports sharing a name run in number order (TX 1, TX 2 ... TX 10), whatever strands they ride', () => {
    const p = {
        locations: [{ id: 'a', name: 'Truck' }, { id: 'b', name: 'FOH' }],
        cables: [{ id: 'c', name: 'T', kind: 'tac', strands: 24, fromLoc: 'a', toLoc: 'b', bad: [] }],
        channels: [
            ['TX 1', 1], ['TX 2', 2], ['TX 3', 3], ['TX 5', 4], ['TX 4', 5], ['TX 10', 6], ['TX 9', 7], ['RX 2', 8], ['RX 1', 9],
        ].map(([port, s], i) => ({ id: 'k' + i, name: 'S' + i, type: 'sdi', strands: 1, flow: 'a2b', cableId: 'c', assigned: [s],
            aName: 'TRUCK', aPort: port, bName: 'FOH', bPort: 'IN ' + (i + 1) })),
    };
    const m = planModel(p, autoAssign(p));
    const truck = m.nodes.find(n => n.name === 'TRUCK');
    assert.deepEqual(truck.ports.map(x => x.label), ['TX 1', 'TX 2', 'TX 3', 'TX 4', 'TX 5', 'TX 9', 'TX 10', 'RX 1', 'RX 2']);
});

test('plan: a signal added at a location waits on its device there, unpatched, until it goes on a fiber', () => {
    const p = show();
    p.channels.push({ id: 'u1', name: 'TX 1', type: 'sdi', strands: 1, flow: 'a2b', homeLoc: 'foh', aName: 'FOH', aPort: 'TX 1', assigned: [] });
    const r = autoAssign(p), m = planModel(p, r);
    const port = m.ports.find(x => x.ch.id === 'u1');
    assert.equal(port.loc, 'foh'); assert.equal(port.cable, null); assert.equal(port.label, 'TX 1');
    assert.equal(m.unpatched, 1); assert.equal(m.unplaced, 0);
    assert.ok(r.problems.find(x => x.linkId === 'u1').unpatched);
});

test('rules: a TX fits an RX of the same kind, an A a B; never TX to TX or across kinds', () => {
    const sdi = f => ({ type: 'sdi', strands: 1, flow: f }), net = side => ({ type: 'sfp-bidi', strands: 1, flow: 'bidi', aSide: side });
    assert.ok(signalFits(sdi('a2b'), sdi('b2a')));
    assert.ok(!signalFits(sdi('a2b'), sdi('a2b')));
    assert.ok(!signalFits(sdi('b2a'), sdi('b2a')));
    assert.ok(signalFits(net('A'), net('B')));
    assert.ok(!signalFits(net('A'), net('A')));
    assert.ok(!signalFits(sdi('a2b'), { type: 'audio', strands: 1, flow: 'b2a' }));
    assert.ok(signalFits({ type: 'camera', strands: 2, flow: 'straight' }, { type: 'camera', strands: 2, flow: 'straight' }));
});

test('plan: a device lists TX, then RX, cameras, audio, network, and LED last', () => {
    const p = {
        locations: [{ id: 'a', name: 'Truck' }, { id: 'b', name: 'FOH' }],
        cables: [{ id: 'c', name: 'T', kind: 'tac', strands: 24, fromLoc: 'a', toLoc: 'b', bad: [] }],
        channels: [
            ['LED 1', 'led', 2, 'duplex'], ['NET A 1', 'sfp-bidi', 1, 'bidi'], ['AUDIO B 1', 'audio', 1, 'bidi'], ['AUDIO A 1', 'audio', 1, 'bidi'], ['CAM 1', 'camera', 2, 'straight'],
            ['RX 1', 'sdi', 1, 'b2a'], ['TX 2', 'sdi', 1, 'a2b'], ['TX 1', 'sdi', 1, 'a2b'],
        ].map(([port, type, strands, flow], i) => ({ id: 'k' + i, name: port, type, strands, flow, cableId: 'c',
            aName: 'TRUCK', aPort: port, bName: 'FOH', bPort: 'P' + i })),
    };
    const truck = planModel(p, autoAssign(p)).nodes.find(n => n.name === 'TRUCK');
    assert.deepEqual(truck.ports.map(x => x.label), ['TX 1', 'TX 2', 'RX 1', 'CAM 1', 'AUDIO A 1', 'AUDIO B 1', 'NET A 1', 'LED 1']);
});
