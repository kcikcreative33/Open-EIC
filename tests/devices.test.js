import test from 'node:test';
import assert from 'node:assert/strict';
import { autoAssign } from '../public/shared.js';
import { builtinLibrary, placeDevice, matchPorts, makeRun, syncFibers, deviceStrands, mirrorName, rangeText, migrateDevices } from '../public/devices.js';

const lib = builtinLibrary();
const D = id => lib.find(d => d.id === id);
const show = () => ({
    locations: [{ id: 'vv', name: 'Video Village' }, { id: 'foh', name: 'FOH' }, { id: 'truck', name: 'Truck' }],
    cables: [], channels: [], racks: [], runs: [],
});
const place = (p, id, name, locId) => { const r = placeDevice(D(id), { name, locId }); p.racks.push(r); return r; };
const connect = (p, a, b) => matchPorts(p, a, b).filter(m => m.b).forEach(m => p.runs.push(makeRun(a, m.a, { rack: b, port: m.b })));
const at = (p, name) => p.channels.find(ch => ch.name === name);

test('the library has the CV Shed, generic SDI ST/LC and the AJA ST fiber minis', () => {
    assert.equal(deviceStrands(D('cv-shed')), 18);
    for (const id of ['gen-sdi-tx-st', 'gen-sdi-rx-st', 'gen-sdi-tx-lc', 'gen-sdi-rx-lc', 'aja-fido-t-st', 'aja-fido-r-st', 'aja-fido-4t-st', 'aja-fido-4r-st']) assert.ok(D(id), id);
    assert.equal(D('aja-fido-4t-st').ports.length, 4);
    assert.ok(D('aja-fido-4t-st').ports.every(x => x.dir === 'tx' && x.connector === 'ST'));
});

test('shed to shed: every port meets its mirror, one ST fiber is added and numbered', () => {
    const p = show();
    const a = place(p, 'cv-shed', 'CV Shed 1', 'vv'), b = place(p, 'cv-shed', 'CV Shed 2', 'foh');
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
    assert.deepEqual([1, 2, 3, 4].map(n => at(p, `CV Shed 1 SDI TX ${n}`).assigned), [[1], [2], [3], [4]]);
    assert.deepEqual([1, 2, 3, 4].map(n => at(p, `CV Shed 1 SDI RX ${n}`).assigned), [[5], [6], [7], [8]]);
    assert.deepEqual(['Network A', 'Network B', 'Audio A', 'Audio B'].map(n => at(p, `CV Shed 1 ${n}`).assigned), [[9], [10], [11], [12]]);
    assert.deepEqual([1, 2, 3].map(n => at(p, `CV Shed 1 HUT ${n}`).assigned), [[13, 14], [15, 16], [17, 18]]);
    const tx = at(p, 'CV Shed 1 SDI TX 1');
    assert.equal(tx.flow, 'a2b');
    assert.equal(tx.bName, 'CV Shed 2');
    assert.equal(tx.bPort, 'SDI RX 1');
    assert.equal(tx.aConv, '');
    assert.equal(autoAssign(p).problems.length, 0);
});

test('a single add-on run either way shares the fiber and keeps everyone else in place', () => {
    const p = show();
    const a = place(p, 'cv-shed', 'Shed VV', 'vv'), b = place(p, 'cv-shed', 'Shed FOH', 'foh');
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
        const x = place(p, 'cv-shed', `A${i}`, 'vv'), y = place(p, 'cv-shed', `B${i}`, 'foh');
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
    const a = place(p, 'cv-shed', 'A', 'vv'), b = place(p, 'cv-shed', 'B', 'foh');
    connect(p, a, b);
    const problems = syncFibers(p);
    assert.equal(p.cables.length, 1);
    assert.ok(problems.length > 0);
    assert.match(problems[0].msg, /full/);
    assert.ok(!p.channels.some(ch => ch.assigned.includes(3)));
});

test('removing runs frees their strands; with no runs left the auto fiber goes', () => {
    const p = show();
    const a = place(p, 'cv-shed', 'A', 'vv'), b = place(p, 'cv-shed', 'B', 'foh');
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
    const a = place(p, 'cv-shed', 'A', 'vv'), b = place(p, 'cv-shed', 'B', 'foh'), c = place(p, 'cv-shed', 'C', 'truck');
    connect(p, a, b);
    assert.equal(matchPorts(p, a, c).length, 0);
    assert.equal(mirrorName('SDI TX 3'), 'SDI RX 3');
    assert.equal(mirrorName('Network A'), 'Network A');
});

test('shows from the first device build become runs', () => {
    const p = show();
    const r = place(p, 'cv-shed', 'Shed', 'vv');
    r.farLocId = 'truck'; r.farName = 'Truck';
    p.cables.push({ id: 'c', name: 'TAC 24', kind: 'tac', strands: 24, fromLoc: 'vv', toLoc: 'truck', connA: 'ST', bad: [] });
    p.channels = r.ports.map((x, i) => ({ id: `k${i}`, rackId: r.id, portId: x.id, cableId: 'c', assigned: [i + 1], strands: 1 }));
    delete p.runs;
    assert.ok(migrateDevices(p));
    assert.equal(p.runs.length, 15);
    syncFibers(p);
    assert.equal(p.cables.length, 1);
    assert.equal(at(p, 'Shed SDI TX 1').bName, 'Truck');
});

test('a sheet holds one 24-strand block: a TAC 72 runs over three diagram and three strand map sheets', async () => {
    const { renderDiagram, renderStrandMap } = await import('../public/render.js');
    const p = show();
    for (let i = 1; i <= 3; i++) connect(p, place(p, 'cv-shed', `A${i}`, 'vv'), place(p, 'cv-shed', `B${i}`, 'foh'));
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
    const a = place(p, 'cv-shed', 'A', 'vv'), b = place(p, 'cv-shed', 'B', 'foh');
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
