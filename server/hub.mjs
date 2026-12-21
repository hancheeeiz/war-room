// The phone page: ONE page for every war room on this computer, so the founder approves and checks progress from a
// phone without opening any chat. It lists each registered war room's progress and what waits on the founder, and
// approves or declines a request exactly as the project's own page does. Every request needs the secret link token.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { registered } from './engine.mjs';
import { explainApproval } from './explain.mjs';
import { Store, userDir } from './store.mjs';
import { chatList } from './chats.mjs';
import { plainSize } from './deletes.mjs';
import { pushFounder } from './push.mjs';
import { APPROVAL_WAIT_HOURS, callTool, expireApprovals, resolveApproval } from './tools.mjs';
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
const MISSED_DAYS = 7;
// A path as the founder reads it on a phone: inside the project from its folder, elsewhere from ~.
const shortPath = (p, dir) => { const r = path.relative(dir, p); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : p.replace(os.homedir(), '~'); };

// "Run 14 of the 9:00 check" and "Run 15 of the 9:00 check" asking the same thing are one item with a count.
const sameAsk = (c) => `${String(c.title || '').replace(/[\d:/.-]+/g, '#').replace(/\s+/g, ' ').trim()}|${String(c.needs || '').replace(/\d+/g, '#').slice(0, 160)}`;
export function groupAsks(chats) {
  const groups = new Map();
  for (const c of chats) {
    const k = sameAsk(c);
    const g = groups.get(k) || { title: c.title || 'A chat', needs: c.needs || '', count: 0, lastMs: 0 };
    g.count += 1;
    if ((c.lastMs || 0) >= g.lastMs) Object.assign(g, { title: c.title || g.title, needs: c.needs || g.needs, lastMs: c.lastMs || 0 });
    groups.set(k, g);
  }
  return [...groups.values()].sort((a, b) => b.lastMs - a.lastMs);
}

// What the page shows: for each war room its progress, each request waiting for the founder (with the items of a
// delete), the chats that asked them something (grouped), and what expired unseen this week.
export function overview() {
  return rooms().map((p) => {
    const store = storeOf(p.dir);
    try { expireApprovals(store); } catch {}
    const s = summary(store);
    const limit = (Number(store.config().approvalExpireHours) || APPROVAL_WAIT_HOURS) * 3600e3;
    const all = store.read('approvals');
    const approvals = all.filter((a) => a.status === 'pending').map((a) => {
      const e = explainApproval(a);
      return {
        id: a.id, who: a.agent, title: e.title, says: e.says, kind: a.type === 'rule' ? 'rule' : a.items?.length ? 'delete' : 'approve',
        risks: (e.risks || []).map((r) => ({ title: r.title, meaning: r.meaning })), command: a.command ? String(a.command).slice(0, 600) : undefined,
        items: a.items?.map((x) => ({ path: x.path, show: shortPath(x.path, p.dir), kind: x.kind, size: x.bytes != null ? `${x.atLeast ? 'at least ' : ''}${plainSize(x.bytes)}` : '' })),
        times: a.times || 1, askedMs: a.askedMs, expiresMs: a.type === 'rule' || !a.askedMs ? null : a.askedMs + limit,
      };
    });
    const cut = Date.now() - MISSED_DAYS * 86400e3;
    const missed = all.filter((a) => a.status === 'expired' && a.type !== 'rule' && Date.parse(a.expired || 0) >= cut && !a.note).map((a) => ({ id: a.id, who: a.agent, title: explainApproval(a).title }));
    let asks = [];
    try { asks = groupAsks(chatList(store, { days: 14 }).filter((c) => c.now === 'needs')).slice(0, 8); } catch {}
    return { dir: p.dir, name: store.config().project || path.basename(p.dir), pct: s.pct, done: s.done, total: s.total, steps: s.steps, review: s.review, approvals, asks, missed };
  });
}

// The founder's decision, from the phone. Only a registered war room can be decided in. `items` is what they ticked
// on a delete (only those may go).
export function decide({ dir, id, yes, items }) {
  const p = rooms().find((x) => x.dir === dir);
  if (!p) throw new Error('That war room is not on this computer.');
  if (items !== undefined && !(Array.isArray(items) && items.length <= 200 && items.every((x) => typeof x === 'string' && x.length < 2000))) throw new Error('Bad list of items.');
  const store = storeOf(p.dir);
  const ap = resolveApproval(store, { id: String(id), yes: yes === true, by: 'founder (phone)', items });
  const what = ap.chosen ? `${ap.id} approved by the founder for these items only: ${ap.chosen.join(', ')}` : `${ap.id} ${ap.status} by the founder: ${ap.action}`;
  callTool(store, 'post_message', { agent: 'founder', to: ap.agent, kind: 'info', text: what });
  try { resumeAfterApproval(store, ap); } catch {}
  return ap;
}

export { pushFounder };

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
      req.on('data', (d) => { body += d; if (body.length > 65536) req.destroy(); });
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

// The page answers one question first: what do I do next? One sentence, then one request at a time.
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="War Room"><meta name="theme-color" content="#14110f"><title>War Room</title><style>
:root{color-scheme:dark;--bg:#14110f;--card:#211c19;--line:#3a322d;--ink:#f4efe9;--dim:#b4a99f;--acc:#f0a35e;--ok:#6cc08b;--bad:#e5645f;--warn:#e8c35a}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.45 -apple-system,system-ui,sans-serif;padding:max(16px,env(safe-area-inset-top)) 16px 48px;max-width:560px;margin:0 auto}
.date{color:var(--dim);font-size:13px;margin-top:6px}h1{font-size:22px;line-height:1.3;margin:4px 0 6px;font-weight:600}.live{color:var(--dim);font-size:13px;display:flex;align-items:center;gap:6px}.live i{width:8px;height:8px;border-radius:50%;background:var(--ok)}
.q{color:var(--dim);font-size:12px;margin:22px 0 8px}.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px}.card.next{border:2px solid var(--acc)}
.tag{display:inline-block;font-size:12px;padding:2px 8px;border-radius:8px;margin-right:6px}.t-approve{background:#3a2f12;color:var(--warn)}.t-delete{background:#3a1715;color:var(--bad)}.t-rule{background:#1d2a3a;color:#8fb8e8}.proj{color:var(--dim);font-size:12px}
h2{font-size:17px;margin:8px 0 4px;font-weight:600}.p{color:var(--dim);font-size:14px;margin:3px 0}.p b{color:var(--ink);font-weight:600}
details{margin-top:8px}summary{color:var(--dim);font-size:13px}code{display:block;background:#0e0c0b;border-radius:8px;padding:8px;margin-top:6px;font:12px/1.35 ui-monospace,monospace;color:#d9cfc5;overflow-wrap:anywhere;max-height:140px;overflow:auto}
.items{margin:10px 0 0;border-top:1px solid var(--line)}.item{display:flex;gap:10px;align-items:flex-start;padding:9px 0;border-bottom:1px solid var(--line);font-size:14px}.item input{width:22px;height:22px;margin:0;flex:none;accent-color:var(--bad)}.item .s{color:var(--dim);font-size:12px}.path{overflow-wrap:anywhere}.all{color:var(--acc);font-size:13px;background:none;border:0;padding:8px 0;flex:none}
.btns{display:flex;gap:8px;margin-top:12px}button.b{flex:1;border:0;border-radius:12px;padding:13px 8px;font-size:15px;font-weight:600;color:#14110f;background:var(--ok)}button.b.del{background:var(--bad)}button.b.no,button.b.later{background:transparent;color:var(--ink);border:1px solid var(--line)}button.b.armed{background:var(--acc)}button.b:disabled{opacity:.5}
.err{color:var(--bad);font-size:13px;margin-top:6px}.row{display:flex;gap:10px;align-items:center;padding:10px 0;border-top:1px solid var(--line)}.row:first-child{border-top:0}.row .g{flex:1;min-width:0}.n{font-size:12px;color:var(--dim);white-space:nowrap}
.bar{height:6px;border-radius:3px;background:var(--line);overflow:hidden;margin-top:5px}.bar b{display:block;height:100%;background:var(--acc)}.pct{font-size:20px;font-weight:600}.done{color:var(--ok)}
</style></head><body><div class="date" id="date"></div><h1 id="head">Loading…</h1><div class="live" id="live"></div><div id="main"></div><script>
const T=new URLSearchParams(location.search).get('t')||'';const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let data=null,later=[],armed=null,busy=false,ticks={};
const ago=ms=>{const m=Math.round((Date.now()-ms)/60000);return m<1?'just now':m<60?m+' min ago':m<1440?Math.round(m/60)+' h ago':Math.round(m/1440)+' days ago'};
const left=ms=>{const m=Math.round((ms-Date.now())/60000);return m<=0?'expiring now':m<60?'expires in '+m+' min':'expires in '+Math.round(m/60)+' h'};
async function load(){if(busy||armed)return;try{const r=await fetch('/api/overview?t='+encodeURIComponent(T));if(!r.ok)throw new Error(r.status===403?'This link is not valid any more. Open the newest link from your Mac.':'Could not load.');data=await r.json();draw()}catch(e){document.getElementById('head').textContent=e.message}}
function queue(){const q=[];for(const r of data.rooms)for(const a of r.approvals)q.push({r,a});q.sort((x,y)=>(later.indexOf(x.a.id+x.r.dir)-later.indexOf(y.a.id+y.r.dir))||((x.a.expiresMs||9e15)-(y.a.expiresMs||9e15)));return q}
function draw(){const q=queue(),asks=data.rooms.reduce((n,r)=>n+r.asks.length,0),missed=data.rooms.reduce((n,r)=>n+r.missed.length,0);
document.getElementById('date').textContent=new Date(data.at).toLocaleDateString([],{weekday:'short',day:'numeric',month:'short'})+' · today';
document.getElementById('head').textContent=q.length?(q.length===1?'One thing waits for you.':q.length+' things wait for you.'):asks?'Nothing to approve. '+asks+' chat question'+(asks>1?'s':'')+' wait for you.':'Nothing waits for you.';
document.getElementById('live').innerHTML='<i></i>Updated '+new Date(data.at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
let h='';if(q.length){h+='<div class="q">Your next one · 1 of '+q.length+'</div>'+card(q[0].r,q[0].a,true);if(q.length>1)h+='<div class="q">After that</div><div class="card">'+q.slice(1,6).map(x=>'<div class="row"><div class="g"><span class="tag t-'+x.a.kind+'">'+kindName(x.a.kind)+'</span>'+esc(x.a.title)+'<div class="proj">'+esc(x.r.name)+' · '+esc(x.a.who)+'</div></div></div>').join('')+(q.length>6?'<div class="row n">and '+(q.length-6)+' more</div>':'')+'</div>'}
const groups=[];for(const r of data.rooms)for(const g of r.asks)groups.push({r,g});
if(groups.length)h+='<div class="q">Chats that asked you something</div><div class="card">'+groups.map(x=>'<div class="row"><div class="g">'+esc(x.g.needs||'Waiting for you')+'<div class="proj">'+esc(x.r.name)+' · '+esc(x.g.title)+' · '+ago(x.g.lastMs)+'</div></div>'+(x.g.count>1?'<span class="n">asked '+x.g.count+' times</span>':'')+'</div>').join('')+'</div>';
if(missed)h+='<details><summary>'+missed+' request'+(missed>1?'s':'')+' expired unseen this week</summary><div class="card" style="margin-top:8px">'+data.rooms.flatMap(r=>r.missed.map(m=>'<div class="row"><div class="g">'+esc(m.title)+'<div class="proj">'+esc(r.name)+' · '+esc(m.who)+' · ask the chat again if it still matters</div></div></div>')).join('')+'</div></details>';
h+='<div class="q">Your projects</div><div class="card">'+(data.rooms.length?data.rooms.map(r=>'<div class="row"><div class="g"><b>'+esc(r.name)+'</b><div class="bar"><b style="width:'+Math.max(0,Math.min(100,r.pct))+'%"></b></div><div class="proj">'+r.done+' of '+r.total+' checks verified'+(r.review?' · '+r.review+' to look at':'')+'</div></div><span class="pct">'+r.pct+'%</span></div>').join(''):'<div class="row">No war rooms on this computer yet.</div>')+'</div>';
document.getElementById('main').innerHTML=h}
const kindName=k=>({approve:'Approve',delete:'Delete',rule:'New rule'}[k]||'Approve');
function card(r,a){const k=a.id+'@'+r.dir,key=esc(k);const risk=a.kind==='delete'?'':(a.risks||[]).map(x=>'<div class="p"><b>'+esc(x.title)+'.</b> '+esc(x.meaning)+'</div>').join('');
const meta=[esc(a.who),a.times>1?'asked '+a.times+' times':'',a.askedMs?ago(a.askedMs):'',a.expiresMs?left(a.expiresMs):''].filter(Boolean).join(' · ');
let items='';if(a.kind==='delete'){const t=ticks[k]||(ticks[k]={});items='<div class="p" style="margin-top:8px">Tick what may go. Everything else stays. A copy is kept first.</div><button class="all" data-all="'+key+'">Tick all</button><div class="items">'+a.items.map((x,i)=>'<label class="item"><input type="checkbox" data-k="'+key+'" data-n="'+i+'"'+(t[i]?' checked':'')+'><div><div class="path">'+esc(x.show||x.path)+(x.kind==='folder'?'/':'')+'</div><div class="s">'+esc(x.kind==='missing'?'not there now':x.kind==='pattern'?'a pattern: whatever matches':x.kind+(x.size?' · '+x.size:''))+'</div></div></label>').join('')+'</div>'}
const yes=a.kind==='delete'?'<button class="b del" data-y="1" data-d="'+esc(r.dir)+'" data-i="'+esc(a.id)+'">Delete ticked</button>':'<button class="b" data-y="1" data-d="'+esc(r.dir)+'" data-i="'+esc(a.id)+'">Approve</button>';
return '<div class="card next"><span class="tag t-'+a.kind+'">'+kindName(a.kind)+'</span><span class="proj">'+esc(r.name)+'</span><h2>'+esc(a.title||'A request')+'</h2>'+(a.says?'<div class="p">'+esc(a.says)+'</div>':'')+risk+'<div class="p" style="font-size:12px;margin-top:6px">'+meta+'</div>'+items+(a.command?'<details><summary>The exact command</summary><code>'+esc(a.command)+'</code></details>':'')+'<div class="btns">'+yes+'<button class="b no" data-y="0" data-d="'+esc(r.dir)+'" data-i="'+esc(a.id)+'">Decline</button><button class="b later" data-later="'+esc(a.id+r.dir)+'">Later</button></div><div class="err"></div></div>'}
document.addEventListener('change',e=>{const c=e.target.closest('input[data-k]');if(!c)return;(ticks[c.dataset.k]||(ticks[c.dataset.k]={}))[c.dataset.n]=c.checked});
document.addEventListener('click',async e=>{const all=e.target.closest('button[data-all]');if(all){const t=ticks[all.dataset.all]||(ticks[all.dataset.all]={});document.querySelectorAll('input[data-k="'+CSS.escape(all.dataset.all)+'"]').forEach(c=>{c.checked=true;t[c.dataset.n]=true});return}
const lt=e.target.closest('button[data-later]');if(lt){later=later.filter(x=>x!==lt.dataset.later);later.push(lt.dataset.later);armed=null;draw();return}
const b=e.target.closest('button[data-i]');if(!b)return;const yes=b.dataset.y==='1';let items;
if(yes&&b.classList.contains('del')){const q=queue()[0];const t=ticks[q.a.id+'@'+q.r.dir]||{};items=q.a.items.filter((x,i)=>t[i]).map(x=>x.path);if(!items.length){b.closest('.card').querySelector('.err').textContent='Tick at least one item, or Decline.';return}}
const label=b.textContent;if(yes&&armed!==b){if(armed){armed.textContent=armed.dataset.l;armed.classList.remove('armed')}armed=b;b.dataset.l=label;b.textContent=items?'Tap again: delete '+items.length:'Tap again to approve';b.classList.add('armed');setTimeout(()=>{if(armed===b){armed=null;b.textContent=label;b.classList.remove('armed')}},6000);return}
armed=null;busy=true;b.disabled=true;try{const r=await fetch('/api/decide?t='+encodeURIComponent(T),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dir:b.dataset.d,id:b.dataset.i,yes,items})});const j=await r.json();if(!r.ok)throw new Error(j.error||'Failed');busy=false;load()}catch(x){busy=false;b.disabled=false;b.closest('.card').querySelector('.err').textContent=x.message}});
load();setInterval(load,15000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)load()});
</script></body></html>`;
