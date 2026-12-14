import test from 'node:test';
import assert from 'node:assert/strict';
import { autoAssign, strandRole } from '../public/shared.js';
import { builtinLibrary, placeDevice, matchPorts, makeRun, syncFibers, deviceStrands, mirrorName, rangeText, migrateDevices, compatible, sideOf, farName, portLabel, firstOfPairs } from '../public/devices.js';

const lib = builtinLibrary();
import { SHED } from './fixtures.js';
const D = id => (id === 'shed' ? SHED : lib.find(d => d.id === id));
const show = () => ({
    locations: [{ id: 'vv', name: 'Video Village' }, { id: 'foh', name: 'FOH' }, { id: 'truck', name: 'Truck' }],
    cables: [], channels: [], racks: [], runs: [],
});
const place = (p, id, name, locId) => { const r = placeDevice(D(id), { name, locId }); p.racks.push(r); return r; };
const connect = (p, a, b) => matchPorts(p, a, b).filter(m => m.b).forEach(m => p.runs.push(makeRun(a, m.a, { rack: b, port: m.b })));
const at = (p, name) => p.channels.find(ch => ch.name === name);

test('the library has generic SDI ST/LC and the AJA ST fiber minis', () => {
    for (const id of ['gen-sdi-tx-st', 'gen-sdi-rx-st', 'gen-sdi-tx-lc', 'gen-sdi-rx-lc', 'aja-fido-t-st', 'aja-fido-r-st', 'aja-fido-4t-st', 'aja-fido-4r-st']) assert.ok(D(id), id);
    assert.equal(D('aja-fido-4t-st').ports.length, 4);
    assert.ok(D('aja-fido-4t-st').ports.every(x => x.dir === 'tx' && x.connector === 'ST'));
});

test('shed to shed: every port meets its mirror, one ST fiber is added and numbered', () => {
    const p = show();
    const a = place(p, 'shed', 'Shed 1', 'vv'), b = place(p, 'shed', 'Shed 2', 'foh');
    connect(p, a, b);
    assert.equal(p.runs.length, 15);
    const problems = syncFibers(p);
    assert.equal(problems.length, 0);
    assert.equal(p.cables.length, 1);
    const c = p.cables[0];
    assert.ok(c.auto);
    assert.equal(c.strands, 24);
    assert.equal(c.connA, 'ST');
    assert.equal(c.connB, '');
    assert.deepEqual([1, 2, 3, 4].map(n => at(p, `Shed 1 TX ${n}`).assigned), [[1], [2], [3], [4]]);
    assert.deepEqual([1, 2, 3, 4].map(n => at(p, `Shed 1 RX ${n}`).assigned), [[5], [6], [7], [8]]);
    assert.deepEqual(['Audio A', 'Audio B', 'Network A', 'Network B'].map(n => at(p, `Shed 1 ${n}`).assigned), [[9], [10], [11], [12]]);
    assert.deepEqual([1, 2, 3].map(n => at(p, `Shed 1 HUT ${n}`).assigned), [[13, 14], [15, 16], [17, 18]]);
    const tx = at(p, 'Shed 1 TX 1');
    assert.equal(tx.flow, 'a2b');
    assert.equal(tx.bName, 'Shed 2');
    assert.equal(tx.bPort, 'RX 1 (12G-SDI)');
    assert.equal(tx.type, 'sdi-12g');
    assert.equal(tx.aConv, '');
    assert.equal(autoAssign(p).problems.length, 0);
});

test('a single add-on run either way shares the fiber and keeps everyone else in place', () => {
    const p = show();
    const a = place(p, 'shed', 'Shed VV', 'vv'), b = place(p, 'shed', 'Shed FOH', 'foh');
    connect(p, a, b);
    syncFibers(p);
    const before = p.channels.map(ch => [ch.name, ch.assigned.join()]);
    const t = place(p, 'aja-fido-t-st', 'FiDO TX', 'foh'), r = place(p, 'aja-fido-r-st', 'FiDO RX', 'vv');
    p.runs.push(makeRun(t, t.ports[0], { rack: r, port: r.ports[0] }));
    syncFibers(p);
    for (const [name, s] of before) assert.equal(at(p, name).assigned.join(), s);
    const add = at(p, 'FiDO TX SDI TX');
    assert.deepEqual(add.assigned, [19]);
    assert.equal(add.flow, 'b2a');
    assert.equal(add.aName, 'FiDO RX');
    assert.equal(p.cables.length, 1);
    assert.equal(p.cables[0].strands, 24);
});

test('the fiber grows to the next size and takes the connector most ports use', () => {
    const p = show();
    for (let i = 1; i <= 3; i++) {
        const x = place(p, 'shed', `A${i}`, 'vv'), y = place(p, 'shed', `B${i}`, 'foh');
        connect(p, x, y);
    }
    syncFibers(p);
    assert.equal(p.cables[0].strands, 72);
    const q = show();
    const t = place(q, 'aja-fido-t', 'T', 'vv'), rr = place(q, 'aja-fido-r', 'R', 'truck');
    q.runs.push(makeRun(t, t.ports[0], { rack: rr, port: rr.ports[0] }));
    const s = place(q, 'gen-sdi-tx-st', 'S', 'vv');
    q.runs.push(makeRun(s, s.ports[0], { locId: 'truck', name: 'Truck patch' }));
    syncFibers(q);
    const c = q.cables[0];
    assert.equal(c.connA, 'LC');
    assert.equal(at(q, 'S SDI TX').aConv, 'ST');
    assert.equal(at(q, 'S SDI TX').bName, 'Truck patch');
    assert.equal(at(q, 'S SDI TX').bPort, 'SDI RX');
});

test('a fiber the user added is used first, and a full one warns instead of splitting', () => {
    const p = show();
    p.cables.push({ id: 'tac12', name: 'TAC 12', kind: 'tac', strands: 12, mode: 'SM', fromLoc: 'vv', toLoc: 'foh', connA: 'ST', bad: [3] });
    const a = place(p, 'shed', 'A', 'vv'), b = place(p, 'shed', 'B', 'foh');
    connect(p, a, b);
    const problems = syncFibers(p);
    assert.equal(p.cables.length, 1);
    assert.ok(problems.length > 0);
    assert.match(problems[0].msg, /full/);
    assert.ok(!p.channels.some(ch => ch.assigned.includes(3)));
});

test('removing runs frees their strands; with no runs left the auto fiber goes', () => {
    const p = show();
    const a = place(p, 'shed', 'A', 'vv'), b = place(p, 'shed', 'B', 'foh');
    connect(p, a, b);
    syncFibers(p);
    p.runs = p.runs.slice(1);
    syncFibers(p);
    assert.equal(p.channels.length, 14);
    assert.equal(rangeText(p.channels.flatMap(ch => ch.assigned)), '2–18');
    p.runs = [];
    syncFibers(p);
    assert.equal(p.cables.length, 0);
    assert.equal(p.channels.length, 0);
});

test('a port is on one run only; names mirror', () => {
    const p = show();
    const a = place(p, 'shed', 'A', 'vv'), b = place(p, 'shed', 'B', 'foh'), c = place(p, 'shed', 'C', 'truck');
    connect(p, a, b);
    assert.equal(matchPorts(p, a, c).length, 0);
    assert.equal(mirrorName('SDI TX 3'), 'SDI RX 3');
    assert.equal(mirrorName('Network A'), 'Network A');
});

test('shows from the first device build become runs', () => {
    const p = show();
    const r = place(p, 'shed', 'Shed', 'vv');
    r.farLocId = 'truck'; r.farName = 'Truck';
    p.cables.push({ id: 'c', name: 'TAC 24', kind: 'tac', strands: 24, fromLoc: 'vv', toLoc: 'truck', connA: 'ST', bad: [] });
    p.channels = r.ports.map((x, i) => ({ id: `k${i}`, rackId: r.id, portId: x.id, cableId: 'c', assigned: [i + 1], strands: 1 }));
    delete p.runs;
    assert.ok(migrateDevices(p));
    assert.equal(p.runs.length, 15);
    syncFibers(p);
    assert.equal(p.cables.length, 1);
    assert.equal(at(p, 'Shed TX 1').bName, 'Truck');
});

test('a sheet holds one 24-strand block: a TAC 72 runs over three diagram and three strand map sheets', async () => {
    const { renderDiagram, renderStrandMap } = await import('../public/render.js');
    const p = show();
    for (let i = 1; i <= 3; i++) connect(p, place(p, 'shed', `A${i}`, 'vv'), place(p, 'shed', `B${i}`, 'foh'));
    syncFibers(p);
    const res = autoAssign(p);
    const dg = renderDiagram(p, res), map = renderStrandMap(p, res);
    assert.equal((dg.match(/<section class="sheet">/g) || []).length, 3);
    for (const r of ['1–24', '25–48', '49–72']) {
        assert.ok(dg.includes(`STRANDS ${r}`), `diagram ${r}`);
        assert.ok(map.includes(`STRANDS ${r}`), `map ${r}`);
    }
});

test('adding a fiber beside the auto one leaves patched runs where they are; new runs fill the new fiber first', () => {
    const p = show();
    const a = place(p, 'shed', 'A', 'vv'), b = place(p, 'shed', 'B', 'foh');
    connect(p, a, b);
    syncFibers(p);
    const auto = p.cables[0];
    p.cables.push({ id: 'mine', name: 'TAC 12 spare', kind: 'tac', strands: 12, mode: 'SM', fromLoc: 'foh', toLoc: 'vv', connA: 'ST', bad: [] });
    syncFibers(p);
    assert.ok(p.channels.every(ch => ch.cableId === auto.id));
    const t = place(p, 'aja-fido-t-st', 'T', 'vv'), r = place(p, 'aja-fido-r-st', 'R', 'foh');
    p.runs.push(makeRun(t, t.ports[0], { rack: r, port: r.ports[0] }));
    syncFibers(p);
    assert.equal(at(p, 'T SDI TX').cableId, 'mine');
    assert.equal(at(p, 'T SDI TX').flow, 'b2a');
});

test('BiDi ends are A or B: shed to shed, Network A meets Network B and Audio A meets Audio B', () => {
    const shed = D('shed');
    const port = id => shed.ports.find(x => x.id === id);
    assert.deepEqual(['neta', 'netb', 'auda', 'audb'].map(id => port(id).side), ['A', 'B', 'A', 'B']);
    assert.match(port('auda').note, /Sescom SES-X-FA2LXBT01/);
    const p = show();
    const a = place(p, 'shed', 'Shed 1', 'vv'), b = place(p, 'shed', 'Shed 2', 'foh');
    connect(p, a, b);
    assert.equal(syncFibers(p).length, 0);
    const net = at(p, 'Shed 1 Network A');
    assert.equal(net.aPort, 'Network A (BiDi A · LC → ST)');
    assert.equal(net.bPort, 'Network B (BiDi B · LC → ST)');
    assert.deepEqual([net.aSide, net.bSide], ['A', 'B']);
    assert.equal(strandRole(net, 0, 'a'), 'BiDi A');
    assert.equal(strandRole(net, 0, 'b'), 'BiDi B');
    const aud = at(p, 'Shed 1 Audio B');
    assert.equal(aud.aPort, 'Audio B (BiDi B)');
    assert.equal(aud.bPort, 'Audio A (BiDi A)');
});

test('an A end never meets an A end: matching skips it, and an old A to A run is flagged', () => {
    const shed = D('shed');
    const netA = shed.ports.find(x => x.id === 'neta'), netB = shed.ports.find(x => x.id === 'netb');
    assert.equal(compatible(netA, netA), false);
    assert.equal(compatible(netA, netB), true);
    // A port with no side set reads it from its name; with neither, any end will do.
    assert.equal(sideOf({ name: 'Network A 1', dir: 'bidi' }), 'A');
    assert.equal(sideOf({ name: 'Network A 1', dir: 'bidi', side: 'B' }), 'B');
    assert.equal(sideOf({ name: 'SDI TX A', dir: 'tx' }), '');
    assert.equal(compatible({ name: 'SFP', dir: 'bidi' }, netA), true);
    assert.equal(farName(netA), 'Network B');
    assert.equal(portLabel({ name: 'SFP', dir: 'bidi', side: 'A', connector: 'LC', equip: '' }), 'SFP (BiDi A)');
    // A truck built with "Network A 1" pairs with the shed's Network B.
    const p = show();
    const truck = { id: 'trk', name: 'Truck', locId: 'truck', ports: [
        { id: 'n1', name: 'Network A 1', type: 'sfp-bidi', dir: 'bidi', strands: 1, connector: 'ST', equip: 'LC' }] };
    p.racks.push(truck);
    const s = place(p, 'shed', 'Shed', 'vv');
    const m = matchPorts(p, truck, s).find(x => x.a.id === 'n1');
    assert.equal(m.b.id, 'netb');
    // The run made before A/B ends existed is kept and flagged.
    p.runs.push(makeRun(truck, truck.ports[0], { rack: s, port: s.ports.find(x => x.id === 'neta') }));
    const probs = syncFibers(p);
    assert.equal(probs.length, 1);
    assert.equal(probs[0].level, 'warn');
    assert.match(probs[0].msg, /Both ends are BiDi A/);
    assert.equal(p.channels[0].assigned.length, 1);
});

test('a BiDi run to an open end names the far end the other side', () => {
    const p = show();
    const sfp = place(p, 'bidi-sfp', 'Switch SFP', 'vv');
    p.runs.push(makeRun(sfp, sfp.ports[0], { locId: 'truck', name: 'Truck patch' }));
    syncFibers(p);
    const ch = p.channels[0];
    const [here, there] = ch.aName === 'Switch SFP' ? [ch.aPort, ch.bPort] : [ch.bPort, ch.aPort];
    assert.equal(here, 'SFP (BiDi A)');
    assert.equal(there, 'SFP (BiDi B)');
    for (const id of ['bidi-sfp-b', 'sescom-fa2lxbt01-a', 'sescom-fa2lxbt01-b']) assert.ok(D(id), id);
    assert.equal(D('sescom-fa2lxbt01-b').ports[0].side, 'B');
    assert.equal(D('sescom-fa2lxbt01-a').ports[0].connector, 'ST');
});

test('Network and Audio ports are BiDi on their own, with A or B read from the name', async () => {
    const { tidyPort, tidyPorts, nameSide } = await import('../public/devices.js');
    // A truck built with Network B as TX and Audio A/B as TX and RX.
    const truck = { name: 'Truck', ports: [
        { id: 'na', name: 'Network A 1', type: 'sfp-bidi', dir: 'bidi', strands: 1, connector: 'ST', equip: 'LC' },
        { id: 'nb', name: 'Network B 1', type: 'sfp-bidi', dir: 'tx', strands: 1, connector: 'ST', equip: '' },
        { id: 'aa', name: 'AUDIO A 1', type: 'audio', dir: 'tx', strands: 1, connector: 'ST', equip: '' },
        { id: 'ab', name: 'AUDIO B 1', type: 'audio', dir: 'rx', strands: 1, connector: 'ST', equip: '' },
        { id: 'tx', name: 'SDI TX A', type: 'sdi', dir: 'tx', strands: 1, connector: 'ST', equip: '' },
        { id: 'cam', name: 'Camera 1', type: 'camera', dir: 'duplex', strands: 2, connector: 'ST', equip: '' },
    ] };
    assert.equal(tidyPorts(truck), true);
    const by = id => truck.ports.find(x => x.id === id);
    assert.deepEqual(['na', 'nb', 'aa', 'ab'].map(id => [by(id).dir, by(id).side]), [['bidi', 'A'], ['bidi', 'B'], ['bidi', 'A'], ['bidi', 'B']]);
    assert.equal(by('nb').equip, 'LC');
    assert.equal(by('tx').dir, 'tx');
    assert.equal(by('tx').side || '', '');
    assert.equal(by('cam').dir, 'duplex');
    assert.equal(tidyPorts(truck), false, 'a second pass changes nothing');
    // A side that is set is kept; a name with no A or B leaves it to the run.
    const sfp = { name: 'SFP', type: 'sfp-bidi', dir: 'bidi', connector: 'LC', side: 'B' };
    tidyPort(sfp);
    assert.equal(sfp.side, 'B');
    assert.equal(sfp.equip || '', '');
    assert.equal(nameSide('NET B 2'), 'B');
    assert.equal(nameSide('Camera 3'), '');
    // Once tidied, the truck's Network B meets the shed's Network A.
    const p = show();
    const t = { ...truck, id: 'trk', locId: 'truck' };
    p.racks.push(t);
    const s = place(p, 'shed', 'Shed', 'foh');
    const m = matchPorts(p, t, s);
    assert.equal(m.find(x => x.a.id === 'nb').b.id, 'neta');
    assert.equal(m.find(x => x.a.id === 'aa').b.id, 'audb');
    assert.equal(m.find(x => x.a.id === 'ab').b.id, 'auda');
});

test('placing a device puts its ports right', () => {
    const d = { id: 'x', name: 'Old truck', kind: 'rack', ports: [{ id: 'n', name: 'Network B', type: 'sfp-bidi', dir: 'tx', strands: 1, connector: 'ST', equip: '' }] };
    const r = placeDevice(d, { name: 'T', locId: 'truck' });
    assert.equal(r.ports[0].dir, 'bidi');
    assert.equal(r.ports[0].side, 'B');
    assert.equal(d.ports[0].dir, 'tx', 'the library copy is left alone');
});

test('SDI is named by its slower end: 3G-SDI if either end is 3G, 12G-SDI only when both are 12G', async () => {
    const { runType, tidyPort } = await import('../public/devices.js');
    const { channelTypeOf } = await import('../public/shared.js');
    for (const id of ['sdi-box-12g', 'sdi-box-3g']) {
        const d = D(id);
        assert.equal(d.ports.length, 16);
        assert.equal(d.ports.filter(x => x.dir === 'tx').length, 8);
        assert.ok(!d.ports.some(x => x.type === 'camera'), 'no HUTs');
        assert.ok(d.ports.every(x => x.connector === 'ST'));
    }
    assert.ok(D('sdi-box-12g').ports.every(x => x.type === 'sdi-12g'));
    assert.ok(D('sdi-box-3g').ports.every(x => x.type === 'sdi-3g'));
    const T = t => ({ type: t });
    assert.equal(runType(T('sdi-12g'), T('sdi-12g')), 'sdi-12g');
    assert.equal(runType(T('sdi-12g'), T('sdi-3g')), 'sdi-3g');
    assert.equal(runType(T('sdi-3g'), T('sdi-12g')), 'sdi-3g');
    assert.equal(runType(T('sdi-3g'), null), 'sdi-3g');
    assert.equal(runType(T('sdi-12g'), null), 'sdi', 'an open end is not known to be 12G');
    assert.equal(runType(T('sdi-12g'), T('sdi')), 'sdi');
    assert.equal(runType(T('camera'), T('camera')), 'camera');
    assert.equal(channelTypeOf('sdi-3g').short, '3G-SDI');
    // A port whose note says the rate takes it as its signal.
    const old = { name: 'TX 1', type: 'sdi', dir: 'tx', connector: 'ST', note: '3G-SDI' };
    tidyPort(old);
    assert.equal(old.type, 'sdi-3g');
    const both = { name: 'TX 1', type: 'sdi', dir: 'tx', connector: 'ST', note: '3G/12G-SDI' };
    tidyPort(both);
    assert.equal(both.type, 'sdi', 'a note naming both rates says nothing');
    // A 3G truck to a 12G shed: the runs read 3G-SDI at both ends.
    const p = show();
    const box3 = place(p, 'sdi-box-3g', 'Truck SDI', 'truck'), shed = place(p, 'shed', 'Shed', 'foh');
    connect(p, box3, shed);
    syncFibers(p);
    const ch = at(p, 'Truck SDI TX 1');
    assert.equal(ch.type, 'sdi-3g');
    assert.match(ch.aPort + ch.bPort, /TX 1 \(3G-SDI\)/);
    assert.match(ch.aPort + ch.bPort, /RX 1 \(3G-SDI\)/);
    assert.equal(p.runs.length, 8, 'four each way meet the shed');
    // A 12G box to the 12G shed stays 12G.
    const q = show();
    connect(q, place(q, 'sdi-box-12g', 'Box', 'truck'), place(q, 'shed', 'Shed', 'foh'));
    syncFibers(q);
    assert.equal(at(q, 'Box TX 1').type, 'sdi-12g');
});

test('a bad strand in a pair replaces only that strand', () => {
    const p = show();
    connect(p, place(p, 'shed', 'A', 'vv'), place(p, 'shed', 'B', 'foh'));
    syncFibers(p);
    const hut3 = at(p, 'A HUT 3');
    assert.deepEqual(hut3.assigned, [17, 18]);
    p.cables[0].bad = [18];
    syncFibers(p);
    assert.deepEqual(at(p, 'A HUT 3').assigned, [17, 19]);
    const r = autoAssign(p);
    assert.deepEqual(r.assignments[hut3.id].strands, [17, 19]);
    // a hand-made channel on a manual fiber does the same
    const q = { cables: [{ id: 'c', strands: 12, bad: [2] }], channels: [{ id: 'x', cableId: 'c', strands: 2, assigned: [1, 2] }, { id: 'y', cableId: 'c', strands: 2, assigned: [3, 4] }] };
    const a = autoAssign(q);
    assert.deepEqual(a.assignments.x.strands, [1, 5]);
    assert.deepEqual(a.assignments.y.strands, [3, 4]);
    assert.match(a.problems[0].msg, /Strand 2 was bad/);
});

test('connecting two sheds starts with one Network and one Audio, not both A and B', () => {
    const p = show();
    const a = place(p, 'shed', 'Shed 1', 'vv'), b = place(p, 'shed', 'Shed FOH 1', 'foh');
    const rows = firstOfPairs(matchPorts(p, a, b).map(m => ({ ...m, on: !!m.b })));
    const on = rows.filter(r => r.on).map(r => r.a.name);
    assert.ok(on.includes('Audio A') && !on.includes('Audio B'));
    assert.ok(on.includes('Network A') && !on.includes('Network B'));
    assert.ok(on.includes('TX 1') && on.includes('HUT 3'));
    // the B end is still offered, just not ticked
    assert.ok(rows.find(r => r.a.name === 'Network B').b);
});

test('NovaStar H5 to a CVT4K-S: BiDi B end to A end, one strand each, backups start unticked', () => {
    assert.equal(deviceStrands(D('novastar-h5')), 6);
    assert.equal(deviceStrands(D('novastar-h9')), 10);
    assert.equal(deviceStrands(D('novastar-cvt10-s')), 2);
    assert.ok(D('novastar-h5').ports.every(x => x.dir === 'bidi' && sideOf(x) === 'B' && x.color === 'purple'));
    assert.ok(D('novastar-cvt4k-s').ports.every(x => x.dir === 'bidi' && sideOf(x) === 'A' && x.color === 'blue'));
    const p = show();
    const h = place(p, 'novastar-h5', 'H5', 'truck'), c = place(p, 'novastar-cvt4k-s', 'CVT 1', 'foh');
    const rows = firstOfPairs(matchPorts(p, h, c).map(m => ({ ...m, on: !!m.b })));
    // the first two OPTs feed the CVT's two main OPTs; its backups start unticked
    const on = rows.filter(r => r.on).map(r => [r.a.name, r.b.name]);
    assert.deepEqual(on, [['Card 1 OPT 1', 'OPT 1'], ['Card 1 OPT 2', 'OPT 2']]);
    rows.filter(r => r.on).forEach(r => p.runs.push(makeRun(h, r.a, { rack: c, port: r.b })));
    syncFibers(p, { locName: id => id, uid: () => Math.random().toString(36).slice(2) });
    const r = autoAssign(p);
    assert.equal(p.channels.length, 2);
    assert.ok(p.channels.every(ch => r.assignments[ch.id].strands.length === 1));
    assert.ok(!r.problems.some(x => x.level !== 'warn'));
});

test('barrels set on a run\'s channel stay when the fibers are synced again', () => {
    const p = show();
    const tx = place(p, 'gen-sdi-tx-st', 'FOH TX', 'foh'), rx = place(p, 'gen-sdi-rx-st', 'VV RX', 'vv');
    p.runs.push(makeRun(tx, tx.ports[0], { locId: 'truck', name: 'Truck' }));
    p.runs.push(makeRun(rx, rx.ports[0], { locId: 'truck', name: 'Truck' }));
    syncFibers(p);
    const [c1, c2] = p.channels;
    const r = autoAssign(p);
    const end = ch => ['a', 'b'].find(e => { const c = p.cables.find(k => k.id === ch.cableId); return (e === 'a' ? c.fromLoc : c.toLoc) === 'truck'; });
    c1[end(c1) + 'Join'] = c2.id; c2[end(c2) + 'Join'] = c1.id;
    syncFibers(p);
    const r2 = autoAssign(p);
    assert.equal(r2.barrels.byLoc.get('truck').length, 1);
    assert.ok(r.assignments[c1.id]);
});
