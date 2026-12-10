import test from 'node:test';
import assert from 'node:assert/strict';
import { autoAssign } from '../public/shared.js';
import { builtinLibrary, placeDevice, matchPorts, makeRun, syncFibers } from '../public/devices.js';
import { renderDiagram } from '../public/render.js';

const lib = builtinLibrary();
const D = id => lib.find(d => d.id === id);
const uid = () => Math.random().toString(36).slice(2, 10);

function ledShow(extra) {
    const p = { name: 'LED', locations: [{ id: 'sr', name: 'SR' }, { id: 'sl', name: 'SL LED' }, { id: 'us', name: 'Upstage LED' }, { id: 'srl', name: 'SR LED' }],
        cables: [], channels: [], racks: [], runs: [] };
    const h9 = placeDevice(D('novastar-h9'), { name: 'SR H9', locId: 'sr' });
    p.racks.push(h9);
    ['sl', 'us', 'srl'].forEach((loc, i) => {
        const c = placeDevice(D('novastar-cvt4k-s'), { name: `${loc} CVT`, locId: loc });
        p.racks.push(c);
        [1, 2].forEach(o => p.runs.push(makeRun(h9, h9.ports.find(x => x.name === `Card ${i + 1} OPT ${o}`), { rack: c, port: c.ports.find(x => x.name === `OPT ${o}`) })));
    });
    if (extra) extra(p);
    const locName = id => p.locations.find(l => l.id === id).name;
    syncFibers(p, { locName, uid });
    const r = autoAssign(p);
    return renderDiagram(p, r);
}
const sheets = html => (html.match(/class="callout"/g) || []).length;

test('short breakouts from one H9 to three CVTs share one sheet', () => {
    const html = ledShow();
    assert.equal(sheets(html), 1);
    assert.match(html, /SL LED, UPSTAGE LED, SR LED/i);
    assert.equal((html.match(/data-pill=/g) || []).length, 3);   // one bubble per fiber
});

test('a long fiber between two places keeps its own sheet', () => {
    const html = ledShow(p => {
        p.locations.push({ id: 'truck', name: 'Truck' }, { id: 'vv', name: 'VV' });
        const a = placeDevice(D('cv-shed'), { name: 'Shed A', locId: 'truck' }), b = placeDevice(D('cv-shed'), { name: 'Shed B', locId: 'vv' });
        p.racks.push(a, b);
        matchPorts(p, a, b).filter(m => m.b).forEach(m => p.runs.push(makeRun(a, m.a, { rack: b, port: m.b })));
    });
    assert.equal(sheets(html), 2);
});

test('patched channels show a check and the fiber counts them; patch notes print', () => {
    assert.doesNotMatch(ledShow(), /class="ok"/);
    const p = { name: 'LED', locations: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], cables: [], channels: [], racks: [], runs: [] };
    const h = placeDevice(D('novastar-h5'), { name: 'H5', locId: 'a' }), c = placeDevice(D('novastar-cvt10-s'), { name: 'CVT', locId: 'b' });
    p.racks.push(h, c);
    p.runs.push(makeRun(h, h.ports[0], { rack: c, port: c.ports[0] }), makeRun(h, h.ports[1], { rack: c, port: c.ports[1] }));
    syncFibers(p, { locName: id => id, uid });
    p.channels[0].patched = true; p.channels[0].patchIn = 'Wall SL';
    const out = renderDiagram(p, autoAssign(p));
    assert.match(out, /class="ok"/);
    assert.match(out, /1\/2 patched/);
    assert.match(out, /Wall SL/);
});
