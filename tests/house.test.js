// House devices: built into this copy only, left out of the public release.
import test from 'node:test';
import assert from 'node:assert/strict';
import { builtinLibrary, deviceStrands } from '../public/devices.js';
import { SHED } from './fixtures.js';

const D = id => builtinLibrary().find(d => d.id === id);

test('the built-in CV Shed reads in panel order, like the test shed', () => {
    const cv = D('cv-shed');
    assert.equal(deviceStrands(cv), 18);
    assert.equal(cv.rev, 9);
    assert.deepEqual(cv.ports.map(x => x.name), SHED.ports.map(x => x.name));
    assert.deepEqual(cv.ports.map(x => [x.type, x.dir, x.side]), SHED.ports.map(x => [x.type, x.dir, x.side]));
});
