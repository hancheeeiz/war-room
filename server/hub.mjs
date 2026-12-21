// The phone page: ONE page for every war room on this computer, so the founder approves and checks progress from a
// phone without opening any chat. It lists each registered war room's progress and what waits on the founder, and
// approves or declines a request exactly as the project's own page does. Every request needs the secret link token.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { registered } from './engine.mjs';
import { explainApproval } from './explain.mjs';
import { Store, userConfig, userDir } from './store.mjs';
import { callTool, expireApprovals, resolveApproval } from './tools.mjs';
import { resumeAfterApproval } from './agents.mjs';
import { summary } from './widget.mjs';

export const HUB_PORT = 4819;
const tokenFile = () => path.join(userDir(), 'phone-token');

// The secret in the phone link: made once and kept in the user folder (never a project), so the link on the phone's
// Home Screen keeps working. `fresh` replaces it, which cuts off every phone that had the old link.
export function phoneToken({ fresh = false } = {}) {
  if (!fresh) { try { const t = fs.readFileSync(tokenFile(), 'utf8').trim(); if (t.length >= 20) return t; } catch {} }
  const t = crypto.randomBytes(24).toString('base64url');
  fs.writeFileSync(tokenFile(), t, { mode: 0o600 });
  return t;
}

// The addresses the phone can use: the Wi-Fi one at home, and the Tailscale one (100.x) from anywhere.
export function phoneLinks(port = HUB_PORT, token = phoneToken()) {
  const out = [];
  for (const nets of Object.values(os.networkInterfaces())) for (const n of nets || []) {
    if (n.family !== 'IPv4' || n.internal) continue;
    const tailscale = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(n.address);
    out.push({ kind: tailscale ? 'anywhere (Tailscale)' : 'same Wi-Fi', url: `http://${n.address}:${port}/?t=${token}` });
  }
  return out;
}

const rooms = () => registered().filter((p) => fs.existsSync(path.join(p.dir, '.warroom', 'config.json')));
const storeOf = (dir) => new Store(path.join(dir, '.warroom'));

// What the page shows: for each war room its progress, its counts and each request waiting for the founder.
export function overview() {
  return rooms().map((p) => {
    const store = storeOf(p.dir);
    try { expireApprovals(store); } catch {}
    const s = summary(store);
    const approvals = store.read('approvals').filter((a) => a.status === 'pending').map((a) => {
      const e = explainApproval(a);
      return { id: a.id, who: a.agent, title: e.title, says: e.says, risks: (e.risks || []).map((r) => ({ title: r.title, meaning: r.meaning })), command: a.command ? String(a.command).slice(0, 300) : undefined, asked: a.asked || a.created };
    });
    return { dir: p.dir, name: store.config().project || path.basename(p.dir), pct: s.pct, done: s.done, total: s.total, steps: s.steps, chats: s.chats, review: s.review, approvals };
  });
}

// The founder's decision, from the phone. Only a registered war room can be decided in.
export function decide({ dir, id, yes }) {
  const p = rooms().find((x) => x.dir === dir);
  if (!p) throw new Error('That war room is not on this computer.');
  const store = storeOf(p.dir);
  const ap = resolveApproval(store, { id: String(id), yes: yes === true, by: 'founder (phone)' });
  callTool(store, 'post_message', { agent: 'founder', to: ap.agent, kind: 'info', text: `${ap.id} ${ap.status} by the founder: ${ap.action}` });
  try { resumeAfterApproval(store, ap); } catch {}
  return ap;
}

// A push to the founder's phone through ntfy (the free app), only for "something waits on you", and never with a
// command or a project's words: just the project's name and the kind of thing. It is the founder's own setup
// (`war-room phone --push`) in the user folder, so a downloaded project cannot turn it on.
export function pushFounder(text) {
  const cfg = userConfig().push;
  if (!cfg?.ntfy || !/^[\w-]{8,64}$/.test(cfg.ntfy)) return false;
  const server = /^https:\/\/[\w.-]+(:\d+)?$/.test(cfg.server || '') ? cfg.server : 'https://ntfy.sh';
  try {
    spawn('curl', ['-s', '-m', '8', '-H', 'Title: War Room', '-H', 'Priority: high', '-d', String(text).slice(0, 200), `${server}/${cfg.ntfy}`], { detached: true, stdio: 'ignore' }).unref();
    return true;
  } catch { return false; }
}

const same = (a, b) => typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function startHub({ port = HUB_PORT, token = phoneToken(), host = '0.0.0.0' } = {}) {
  const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!same(url.searchParams.get('t') || req.headers['x-war-room-token'], token)) { res.writeHead(403); return res.end('Forbidden'); }
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" });
      return res.end(PAGE);
    }
    if (req.method === 'GET' && url.pathname === '/api/overview') { try { return json(res, 200, { at: new Date().toISOString(), rooms: overview() }); } catch (e) { return json(res, 500, { error: e.message }); } }
    if (req.method === 'POST' && url.pathname === '/api/decide') {
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON only.' });
      if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'Cross-site request refused.' });
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 4000) req.destroy(); });
      req.on('end', () => {
        let b;
        try { b = JSON.parse(body); } catch { return json(res, 400, { error: 'Bad request.' }); }
        try { const ap = decide(b); return json(res, 200, { ok: true, status: ap.status }); } catch (e) { return json(res, 400, { error: e.message }); }
      });
      return;
    }
    res.writeHead(404); res.end('Not found');
  });
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => resolve(server)); });
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="War Room"><meta name="theme-color" content="#14110f"><title>War Room</title><style>
:root{color-scheme:dark;--bg:#14110f;--card:#211c19;--line:#3a322d;--ink:#f4efe9;--dim:#b4a99f;--acc:#f0a35e;--ok:#6cc08b;--bad:#e5645f}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.4 -apple-system,system-ui,sans-serif;padding:max(16px,env(safe-area-inset-top)) 16px 40px}
h1{font-size:22px;margin:8px 0 2px}.sub{color:var(--dim);font-size:13px;margin-bottom:16px}
.room{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px;margin-bottom:14px}
.top{display:flex;justify-content:space-between;align-items:baseline;gap:8px}.name{font-weight:700;font-size:18px}.pct{font-size:28px;font-weight:800;color:var(--acc)}
.dots{display:flex;gap:4px;margin:8px 0}.dots i{flex:1;height:8px;border-radius:4px;background:var(--line)}.dots i b{display:block;height:100%;border-radius:4px;background:var(--acc)}
.meta{color:var(--dim);font-size:13px}.ap{border-top:1px solid var(--line);margin-top:12px;padding-top:12px}.ap h3{margin:0 0 4px;font-size:16px}.ap p{margin:2px 0;color:var(--dim);font-size:14px}
code{display:block;background:#0e0c0b;border-radius:8px;padding:8px;margin:8px 0;font:12px/1.35 ui-monospace,monospace;color:#d9cfc5;overflow-wrap:anywhere;max-height:110px;overflow:auto}
.btns{display:flex;gap:10px;margin-top:10px}button{flex:1;border:0;border-radius:12px;padding:14px;font-size:16px;font-weight:700;color:#14110f;background:var(--ok)}button.no{background:var(--card);color:var(--ink);border:1px solid var(--line)}button.armed{background:var(--acc)}button:disabled{opacity:.5}
.none{color:var(--ok);font-size:14px;margin-top:10px}.err{color:var(--bad);font-size:13px;margin-top:6px}
</style></head><body><h1>War Room</h1><div class="sub" id="sub">Loading…</div><div id="rooms"></div><script>
const T=new URLSearchParams(location.search).get('t')||'';const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));let armed=null,busy=false;
async function load(){if(busy||armed)return;try{const r=await fetch('/api/overview?t='+encodeURIComponent(T));if(!r.ok)throw new Error(r.status===403?'This link is not valid any more. Open the newest link from your Mac.':'Could not load.');const j=await r.json();draw(j)}catch(e){document.getElementById('sub').textContent=e.message}}
function draw(j){const n=j.rooms.reduce((a,r)=>a+r.approvals.length,0);document.getElementById('sub').textContent=(n?n+' waiting for you':'Nothing waits for you')+' · updated '+new Date(j.at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
document.getElementById('rooms').innerHTML=j.rooms.length?j.rooms.map(room).join(''):'<div class="room">No war rooms on this computer yet.</div>'}
function room(r){const dots=(r.steps||[]).map(s=>'<i><b style="width:'+Math.max(0,Math.min(100,s.p))+'%"></b></i>').join('');
return '<div class="room"><div class="top"><span class="name">'+esc(r.name)+'</span><span class="pct">'+r.pct+'%</span></div>'+(dots?'<div class="dots">'+dots+'</div>':'')+'<div class="meta">'+r.done+' of '+r.total+' checks · '+r.chats+' chats need you · '+r.review+' to check</div>'+(r.approvals.length?r.approvals.map(a=>ap(r,a)).join(''):'<div class="none">Nothing waits here.</div>')+'</div>'}
function ap(r,a){const risk=(a.risks||[]).map(x=>'<p><b>'+esc(x.title)+'.</b> '+esc(x.meaning)+'</p>').join('');
return '<div class="ap"><h3>'+esc(a.title||'A request')+'</h3><p>Asked by '+esc(a.who)+'</p>'+(a.says?'<p>'+esc(a.says)+'</p>':'')+risk+(a.command?'<code>'+esc(a.command)+'</code>':'')+'<div class="btns"><button data-d="'+esc(r.dir)+'" data-i="'+esc(a.id)+'" data-y="1">Approve</button><button class="no" data-d="'+esc(r.dir)+'" data-i="'+esc(a.id)+'" data-y="0">Decline</button></div><div class="err"></div></div>'}
document.addEventListener('click',async e=>{const b=e.target.closest('button[data-i]');if(!b)return;const yes=b.dataset.y==='1';
if(yes&&armed!==b){if(armed){armed.textContent='Approve';armed.classList.remove('armed')}armed=b;b.textContent='Tap again to approve';b.classList.add('armed');setTimeout(()=>{if(armed===b){armed=null;b.textContent='Approve';b.classList.remove('armed')}},6000);return}
armed=null;busy=true;b.disabled=true;try{const r=await fetch('/api/decide?t='+encodeURIComponent(T),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dir:b.dataset.d,id:b.dataset.i,yes})});const j=await r.json();if(!r.ok)throw new Error(j.error||'Failed');busy=false;load()}catch(x){busy=false;b.disabled=false;b.closest('.ap').querySelector('.err').textContent=x.message}});
load();setInterval(load,15000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)load()});
</script></body></html>`;
