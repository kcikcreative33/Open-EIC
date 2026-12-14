// Patch mode on a phone: pick a fiber, pick your end, then one patch at a
// time with big buttons. Checkmarks and notes save straight to the planner,
// and everyone else's show up here live, so a person at each end can patch
// the same fiber at once.
import { autoAssign, applyPatch } from './shared.js';
import { mountPatch } from './patchui.js';

const $ = s => document.querySelector(s);
let project = null, result = null;
// /p/<show> is a link to one show (it asks for that show's patch password
// when the site has login on). /patch follows whichever show is open.
const pinned = (location.pathname.match(/^\/p\/([^/]+)/) || [])[1] || null;

const ui = mountPatch($('#root'), {
    project: () => project, result: () => result, key: 'ofp.phone',
    save: async (id, body, quiet) => {
        const ch = (project.channels || []).find(x => x.id === id);
        if (ch) applyPatch(ch, body);
        if (!quiet) ui.draw();
        try {
            const r = await fetch(`/api/projects/${encodeURIComponent(project.id)}/patch/${encodeURIComponent(id)}`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            if (r.status === 401) { location.href = `/login?next=${encodeURIComponent(location.pathname)}`; return; }
            if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
            $('#err').textContent = '';
        } catch (e) { $('#err').textContent = `Not saved: ${e.message}`; }
    },
});

async function load() {
    const res = await fetch(pinned ? `/api/projects/${encodeURIComponent(pinned)}` : '/api/active', { cache: 'no-store' });
    if (res.status === 401) { location.href = `/login?next=${encodeURIComponent(location.pathname)}`; return; }
    project = res.ok ? await res.json() : null;
    result = project ? autoAssign(project) : null;
    $('#show').textContent = project ? project.name || 'Fiber' : 'No show open';
    if (!ui.typing()) ui.draw();
}

function listen() {
    const es = new EventSource('/events');
    es.onopen = () => { $('#dot').classList.add('on'); load(); };
    es.onerror = () => { $('#dot').classList.remove('on'); };
    es.onmessage = ev => {
        const m = JSON.parse(ev.data);
        if ((m.type === 'active' && !pinned) || (m.type === 'project' && project && m.id === project.id)) load();
    };
}
listen();
