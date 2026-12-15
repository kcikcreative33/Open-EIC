// A small "who am I" badge for the editor: your name and role, a link to the
// admin page (admins only) and Log out (only when the site has login on).
(async () => {
  let s;
  try { s = await (await fetch('/api/auth/session', { cache: 'no-store' })).json(); } catch { return; }
  if (!s || (!s.authenticated && s.enabled)) return;
  const admin = s.role === 'admin';
  if (!s.enabled && !admin) return;
  const box = document.createElement('div');
  box.className = 'noprint';
  box.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:50;font:11px/1.2 -apple-system,system-ui,sans-serif;background:#1f1f1fe6;color:#aaa;border:1px solid #444;border-radius:6px;padding:4px 8px;display:flex;gap:8px;align-items:center';
  const parts = [];
  if (s.enabled) parts.push(`<span>${esc(s.name)} · ${esc(s.role)}</span>`);
  if (admin) parts.push('<a href="/admin" target="_blank" style="color:#7ab4ff">Activity &amp; access</a>');
  if (s.enabled) parts.push('<a href="#" id="ofp-out" style="color:#7ab4ff">Log out</a>');
  box.innerHTML = parts.join('');
  document.body.appendChild(box);
  const out = box.querySelector('#ofp-out');
  if (out) out.onclick = async e => { e.preventDefault(); await fetch('/api/auth/logout', { method: 'POST' }); location.href = '/login'; };
  function esc(t) { return String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
})();
