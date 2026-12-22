import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { autoAssign, applyPatch } from '../public/shared.js';
import { renderDiagram } from '../public/render.js';

// Three small shows, as plain cables and channels (what the app saves):
//   ledH9     one H9 at SR feeding three CVTs over short breakouts
//   ledLong   the same, plus a 24-strand fiber Truck to VV with 8 channels on it
//   ledPatch  two channels A to B, for the patched-ends checks
const SHOWS = JSON.parse(fs.readFileSync(new URL('./fixtures.json', import.meta.url), 'utf8'));
const show = key => structuredClone({ ...SHOWS[key] });
const draw = p => renderDiagram(p, autoAssign(p));
const sheets = html => (html.match(/<section class="sheet"/g) || []).length;

test('short breakouts from one H9 to three CVTs share one sheet', () => {
    const html = draw(show('a'));
    assert.equal(sheets(html), 1);
    assert.match(html, /SL\sLED \/ UPSTAGE\sLED \/ SR\sLED/i);
    assert.equal((html.match(/data-pill=/g) || []).length, 3);   // one bubble per fiber
});

test('a long fiber between two places keeps its own sheet', () => {
    assert.equal(sheets(draw(show('b'))), 2);
});

test('each end is checked off on its own side; the fiber counts patched ends; notes print', () => {
    assert.doesNotMatch(draw(show('a')), /class="ok"/);
    const p = show('c');
    applyPatch(p.channels[0], { patchedA: true, patchIn: 'Wall SL' });
    let out = draw(p);
    assert.equal((out.match(/class="ok"/g) || []).length, 1);   // only the A side
    assert.match(out, /1\/4 ends patched/);
    assert.match(out, /Wall SL/);
    // an older single 'patched' counts for both ends
    p.channels[1].patched = true;
    applyPatch(p.channels[0], { patchedB: true });
    out = draw(p);
    assert.match(out, /✓ all patched/);
});

test('paperwork calls a camera HUT a SHED', () => {
    const p = { name: 'Cam', locations: [{ id: 't', name: 'Truck' }, { id: 'f', name: 'FOH' }],
        cables: [{ id: 'c1', name: 'TAC A', fromLoc: 't', toLoc: 'f', strands: 12, connA: 'ST', connB: 'ST', bad: [] }],
        channels: [{ id: 'k1', name: 'Cam 1', cableId: 'c1', strands: 2, flow: 'straight', type: 'camera', aName: 'TRUCK', aPort: 'HUT 1', bName: 'FOH', bPort: 'HUT 1' }] };
    const html = draw(p);
    assert.ok(html.includes('SHED 1'));
    assert.ok(!/\bHUT\b/.test(html.replace(/HUT-CP/g, '')));
});

test('paper: a bigger sheet keeps the type its size on paper and holds more strands', () => {
    // an empty 48-strand fiber shows every strand: two Letter sheets, one ARCH C
    const p = { id: 'x', locations: [{ id: 'a', name: 'Truck' }, { id: 'b', name: 'Stage' }],
        cables: [{ id: 'c', name: 'TAC 48', kind: 'tac', strands: 48, fromLoc: 'a', toLoc: 'b' }], channels: [] };
    assert.equal(sheets(draw(p)), 2);
    p.sheetSize = 'archc';
    const html = draw(p);
    assert.equal(sheets(html), 1);
    assert.match(html, /data-paper="archc" style="--k:0.45833;aspect-ratio:24 \/ 18"/);
});

test('a patch mark keeps who made it, and forgets it when unmarked', () => {
    const ch = {};
    applyPatch(ch, { patchedA: true, by: 'Jared' });
    assert.equal(ch.patchedABy, 'Jared');
    applyPatch(ch, { patchedA: true, by: 'Crew' });      // already patched: the first name stays
    assert.equal(ch.patchedABy, 'Jared');
    applyPatch(ch, { patchedA: false, by: 'Crew' });
    assert.equal(ch.patchedABy, undefined);
});
