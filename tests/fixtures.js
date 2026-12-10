// A shed panel for the tests, laid out as a typical camera shed reads:
// TX 1, RX 1 ... RX 4 (12G-SDI), Audio A/B and Network A/B BiDi, 3 camera
// units. The tests use it rather than a built-in, so they don't depend on
// which house devices ship in the library.
import { PORT_DIRS, tidyPort } from '../public/devices.js';

const P = (id, name, type, dir, connector, extra = {}) => {
    const p = { id, name, type, dir, strands: PORT_DIRS[dir].strands, connector, equip: '', side: '', color: '', note: '', ...extra };
    tidyPort(p);
    return p;
};
const AUDIO = 'Sescom SES-X-FA2LXBT01, 2+2 XLR';

export const SHED = {
    id: 'test-shed', name: 'Test Shed', manufacturer: 'Generic', model: 'Camera shed', category: 'Rack', kind: 'rack', mode: 'SM', notes: '',
    ports: [
        ...[1, 2, 3, 4].flatMap(n => [P(`tx${n}`, `TX ${n}`, 'sdi-12g', 'tx', 'ST'), P(`rx${n}`, `RX ${n}`, 'sdi-12g', 'rx', 'ST')]),
        P('auda', 'Audio A', 'audio', 'bidi', 'ST', { side: 'A', note: AUDIO }),
        P('audb', 'Audio B', 'audio', 'bidi', 'ST', { side: 'B', note: AUDIO }),
        P('neta', 'Network A', 'sfp-bidi', 'bidi', 'ST', { equip: 'LC', side: 'A', color: 'blue', note: 'BiDi SFP' }),
        P('netb', 'Network B', 'sfp-bidi', 'bidi', 'ST', { equip: 'LC', side: 'B', color: 'purple', note: 'BiDi SFP' }),
        ...[1, 2, 3].map(n => P(`hut${n}`, `HUT ${n}`, 'camera', 'duplex', 'ST', { note: 'camera unit, fiber A + B' })),
    ],
};
