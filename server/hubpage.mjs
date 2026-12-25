// The phone page. Three tabs, each answering one question: Today (how are things, what do I do next, who is doing what),
// Projects (how far is each project, which chats work under which milestone) and Talk (I want to tell it something).
// It patches itself from a live stream, so nothing reloads, and never while the founder is typing an answer. Plain
// JavaScript with no libraries; every value from the server goes through esc().
export const PAGE = String.raw`<!doctype html><html lang="zh-HK"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="War Room"><meta name="theme-color" content="#14110f"><title>War Room</title><style>
:root{color-scheme:dark;--bg:#14110f;--card:#211c19;--line:#3a322d;--ink:#f4efe9;--dim:#b4a99f;--acc:#f0a35e;--ok:#6cc08b;--bad:#e5645f;--warn:#e8c35a}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.45 -apple-system,system-ui,sans-serif;padding:max(16px,env(safe-area-inset-top)) 16px 96px;max-width:560px;margin:0 auto}
.date{color:var(--dim);font-size:13px;margin-top:6px}h1{font-size:22px;line-height:1.3;margin:4px 0 6px;font-weight:600}.live{color:var(--dim);font-size:13px;display:flex;align-items:center;gap:6px}.live i{width:8px;height:8px;border-radius:50%;background:var(--ok)}.live.off i{background:var(--warn)}
.clip{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}.q{color:var(--dim);font-size:12px;margin:22px 0 8px}.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px}.card.next{border:2px solid var(--acc)}.card.link{cursor:pointer}
.tag{display:inline-block;font-size:12px;padding:2px 8px;border-radius:8px;margin-right:6px}.t-approve{background:#3a2f12;color:var(--warn)}.t-delete{background:#3a1715;color:var(--bad)}.t-rule{background:#1d2a3a;color:#8fb8e8}.t-question{background:#2f2417;color:var(--acc)}.t-goal{background:#17301f;color:var(--ok)}.t-task{background:#3a1715;color:var(--bad)}.proj{color:var(--dim);font-size:12px}
h2{font-size:17px;margin:8px 0 4px;font-weight:600}.p{color:var(--dim);font-size:14px;margin:3px 0}.p b{color:var(--ink);font-weight:600}
details{margin-top:8px}summary{color:var(--dim);font-size:13px}code{display:block;background:#0e0c0b;border-radius:8px;padding:8px;margin-top:6px;font:12px/1.35 ui-monospace,monospace;color:#d9cfc5;overflow-wrap:anywhere;max-height:140px;overflow:auto}
.items{margin:10px 0 0;border-top:1px solid var(--line)}.item{display:flex;gap:10px;align-items:flex-start;padding:9px 0;border-bottom:1px solid var(--line);font-size:14px}.item input{width:22px;height:22px;margin:0;flex:none;accent-color:var(--bad)}.item .s{color:var(--dim);font-size:12px}.path{overflow-wrap:anywhere}.all{color:var(--acc);font-size:13px;background:none;border:0;padding:8px 0;flex:none}
.btns{display:flex;gap:8px;margin-top:12px}button.b{flex:1;border:0;border-radius:12px;padding:13px 8px;font-size:15px;font-weight:600;color:#14110f;background:var(--ok)}button.b.del{background:var(--bad)}button.b.no,button.b.later{background:transparent;color:var(--ink);border:1px solid var(--line)}button.b.armed{background:var(--acc)}button.b:disabled{opacity:.5}
.ask{white-space:pre-wrap;overflow-wrap:anywhere}.ask.long{font-size:15px;font-weight:400;line-height:1.5}.own{display:flex;gap:8px;margin-top:12px}.own textarea{flex:1;min-width:0;font:inherit;background:#0e0c0b;color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:10px 12px;resize:vertical}.own button.b{flex:none;padding:0 18px}.two{flex-wrap:wrap}.two button.b{flex:1 1 40%}.skip{display:block;margin:8px auto 0;background:none;border:0;color:var(--dim);font-size:14px;padding:8px}
button.b.mini{flex:none;padding:8px 12px;font-size:13px}.find{width:100%;font:inherit;background:#0e0c0b;color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin-bottom:6px}.mem{overflow-wrap:anywhere;white-space:pre-wrap}
.err{color:var(--bad);font-size:13px;margin-top:6px}.lost #main .b,.lost #main .all{opacity:.4;pointer-events:none}.row{display:flex;gap:10px;align-items:center;padding:10px 0;border-top:1px solid var(--line)}.row:first-child{border-top:0}.row .g{flex:1;min-width:0}.n{font-size:12px;color:var(--dim);white-space:nowrap}
.bar{height:6px;border-radius:3px;background:var(--line);overflow:hidden;margin-top:5px}.bar b{display:block;height:100%;background:var(--acc)}.pct{font-size:20px;font-weight:600}.late{color:var(--bad);font-size:12px}
.doing{display:flex;gap:8px;align-items:flex-start;margin-top:6px;font-size:13px;color:var(--dim)}.doing i{width:8px;height:8px;border-radius:50%;background:var(--ok);flex:none;margin-top:6px}.doing b{color:var(--ink);font-weight:500}
.bub{max-width:86%;border-radius:14px;padding:9px 12px;margin-top:8px;white-space:pre-wrap;overflow-wrap:anywhere;width:fit-content}.bub.me{margin-left:auto;background:#3a2a17;color:var(--acc)}.bub.it{background:var(--card)}.bub.news{background:none;border:1px solid var(--line);font-size:13px;color:var(--dim)}.bub .proj{margin-top:2px}.pic{display:block;margin-top:6px;color:inherit}.pic img{display:block;height:240px;max-width:100%;object-fit:contain}.talking{padding-bottom:150px}.say{position:fixed;left:0;right:0;bottom:calc(38px + max(10px,env(safe-area-inset-bottom)));display:flex;gap:8px;max-width:560px;margin:0 auto;padding:8px 16px;background:var(--bg)}.say[hidden]{display:none}.say{flex-wrap:wrap}.say .rule{flex:1 0 100%;margin:0;align-items:center}.rule[hidden],#send[hidden]{display:none}.rule span{font-size:13px;color:var(--dim)}.rule button.b{padding:11px 8px}.say input{flex:1;min-width:0;font:inherit;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:11px 12px}.say button{border:0;border-radius:12px;padding:0 18px;font-size:15px;font-weight:600;background:var(--acc);color:#14110f}.back{background:none;border:0;color:var(--acc);font-size:15px;padding:8px 0}.nav{position:fixed;left:0;right:0;bottom:0;display:flex;justify-content:center;gap:0;background:#1a1613;border-top:1px solid var(--line);padding:8px 16px max(10px,env(safe-area-inset-bottom))}.nav button{flex:1;max-width:240px;background:none;border:0;color:var(--dim);font-size:13px;padding:6px}.nav button.on{color:var(--acc);font-weight:600}
.md{overflow-wrap:anywhere;line-height:1.65}.md h1{font-size:21px}.md h2{font-size:18px;margin:22px 0 6px}.md h3,.md h4,.md h5,.md h6{font-size:16px;margin:18px 0 4px}.md p{margin:10px 0}.md ul,.md ol{padding-left:22px;margin:10px 0}.md li{margin:5px 0}.md a{color:var(--acc)}.md blockquote{margin:12px 0;padding:2px 14px;border-left:3px solid var(--acc);color:var(--dim)}.md code{display:inline;padding:1px 5px;max-height:none}.md pre{background:#0e0c0b;border-radius:10px;padding:10px;overflow:auto}.md pre code{padding:0;margin:0;white-space:pre;overflow-wrap:normal}.md hr{border:0;border-top:1px solid var(--line);margin:18px 0}.md-table{overflow-x:auto}.md table{border-collapse:collapse;font-size:14px}.md th,.md td{border:1px solid var(--line);padding:6px 9px;text-align:left}
.row.link{cursor:pointer}.cat{display:flex;width:100%;gap:8px;background:none;border:0;border-top:1px solid var(--line);color:var(--ink);font:inherit;text-align:left;padding:12px 0}.cat:first-child{border-top:0}.cat .g{flex:1}a.b{flex:1;text-align:center;text-decoration:none;border-radius:12px;padding:13px 8px;font-size:15px;font-weight:600;color:#14110f;background:var(--ok)}
</style></head><body><div class="date" id="date"></div><h1 id="head">載入緊…</h1><div class="live" id="live"></div><div class="err" id="lost" hidden></div><div id="main"></div><div class="nav"><button data-tab="today" class="on">今日</button><button data-tab="projects">項目</button><button data-tab="talk">對話</button></div><div class="say" id="say" hidden><div class="btns rule" id="rule" hidden></div><input id="words" placeholder="想我做乜？" autocomplete="off" enterkeyhint="send"><button id="send">傳</button></div><script>
const T=new URLSearchParams(location.search).get('t')||'';const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const MOST=4000,TOO_LONG='太長（最多 4000 字），請分開講。';
let data=null,later=[],armed=null,busy=false,ticks={},tab='today',open=null,liveOk=false,seen='';
// drafts: half-typed answers by item. shown: the questions and goals on screen, as they were drawn. note: what came of
// the last answer. stale: something newer than the screen is waiting to be drawn. box: who the Talk box speaks to.
let drafts={},shown={},note=null,stale=false,box='',editing=null,topKey='';
const ago=ms=>{if(!ms)return '之前';const m=Math.round((Date.now()-ms)/60000);return m<1?'啱啱':m<60?m+' 分鐘前':m<1440?Math.round(m/60)+' 個鐘前':Math.round(m/1440)+' 日前'};
const left=ms=>{const m=Math.round((ms-Date.now())/60000);return m<=0?'就嚟過期':m<60?m+' 分鐘後過期':Math.round(m/60)+' 個鐘後過期'};
const typing=()=>[...document.querySelectorAll('#main textarea')].some(e=>e===document.activeElement||e.value.trim())||!!document.activeElement?.dataset?.find;
// turned: when an update put another card in the place of the one on screen. A tap right then was meant for the old one.
let turned=0;
function redraw(){if(busy||armed||typing()||lib.book){stale=true;return}const was=topKey;draw();if(was&&topKey!==was)turned=Date.now()}
// The Mac cannot be reached (asleep, another network, War Room restarting): what is on screen is old, and nothing in it can
// be pressed until it is back.
function reach(ok){const l=document.getElementById('lost');document.body.classList.toggle('lost',!ok);l.hidden=ok;
if(!ok){l.textContent='連唔到部 Mac：佢可能瞓咗，或者部電話唔喺同一個網絡。'+(data?'下面係 '+new Date(data.at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})+' 嘅舊資料，而家撳唔到掣。':'')+'連返之後會自己更新。';if(!data)document.getElementById('head').textContent='未連到'}}
function take(j){reach(true);data=j;redraw()}
async function post(path,body){let r;try{r=await fetch(path+'?t='+encodeURIComponent(T),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})}catch{throw new Error('傳唔到。睇下部電話有冇網絡，同埋部 Mac 有冇開住。')}const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'唔得');return j}
async function load(){if(busy||armed)return;let r;try{r=await fetch('/api/overview?t='+encodeURIComponent(T))}catch{reach(false);return}reach(true);try{if(!r.ok)throw new Error(r.status===403?'呢條連結失效咗。喺 Mac 攞最新嗰條。':'載入唔到。');take(await r.json())}catch(e){document.getElementById('head').textContent=e.message}}
function connect(){if(!window.EventSource)return;const es=new EventSource('/api/events?t='+encodeURIComponent(T));es.onmessage=e=>{liveOk=true;try{take(JSON.parse(e.data))}catch{}};es.onerror=()=>{liveOk=false;setLive()}}
function setLive(){const l=document.getElementById('live');l.className='live'+(liveOk?'':' off');l.innerHTML='<i></i>'+(liveOk?'即時':'每 15 秒更新')+(data?' · '+new Date(data.at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):'')}
// Everything that waits for the founder, the newest first: approvals (a), questions and new goals (w). Rules come last.
// One they have begun (half an answer, a ticked item) stays in front of what came in since.
const begun=x=>!!String(drafts[x.k]||'').trim()||!!x.a&&Object.values(ticks[x.a.id+'@'+x.a.dir]||{}).some(Boolean);
// A way of working somebody proposed is not in it: it stands by itself at the foot of Today and is not counted.
const asked=r=>r.approvals.filter(a=>!a.way);
function queue(){const q=[];for(const r of data.rooms){for(const a of asked(r))q.push({r,a,k:a.id+a.dir,kind:a.kind,at:a.askedMs||0});for(const w of r.waiting||[])q.push({r,w,k:w.key+w.dir,kind:w.kind==='chat'?'question':w.kind,at:w.atMs||0})}
return q.sort((x,y)=>(later.indexOf(x.k)-later.indexOf(y.k))||(begun(y)-begun(x))||((x.kind==='rule')-(y.kind==='rule'))||(y.at-x.at))}
const kindName=k=>({approve:'批准',delete:'刪嘢',rule:'新規矩',question:'問你',goal:'新目標',task:'卡住'}[k]||'批准');
const CHOICES={keep:'照做',improve:'做改良版',later:'遲啲先做',drop:'唔做'};
const stopBtn=c=>c.stop?'<button class="all" data-stop="'+esc(c.stop)+'" data-c="'+esc(c.id)+'">⏹ 停</button>':'';
function doingRows(list){return list.map(c=>'<div class="doing"><i></i><div><b>'+esc(c.title)+'</b>'+(c.doing?' · '+esc(c.doing):'')+'<div class="proj">'+ago(c.agoMs)+(c.model?' · '+esc(c.model):'')+'</div>'+stopBtn(c)+'</div></div>').join('')}
// Ends a chat's 做到完. What came of it stands in the row until the next update.
async function stop(b){b.disabled=true;try{const j=await post('/api/stop',{dir:b.dataset.stop,id:b.dataset.c});b.outerHTML='<div class="proj">'+esc(j.line)+'</div>'}catch(x){b.disabled=false;alert(x.message)}}
async function dropReminder(b){b.disabled=true;try{await post('/api/reminder',{id:b.dataset.rem});data.reminders=(data.reminders||[]).filter(x=>x.id!==b.dataset.rem);redraw();load()}catch(x){b.disabled=false;alert(x.message);load()}}
// The Talk box: for War Room on the Talk tab, for one project on its own view. Each keeps its own half-typed words.
function sayBox(){const room=tab==='projects'&&open!==null&&data.rooms.find(r=>r.name===open),to=tab==='talk'?'talk':room?'p:'+room.name:'',i=document.getElementById('words');
if(to!==box){drafts['say:'+box]=i.value;i.value=drafts['say:'+to]||'';box=to}
i.placeholder=room?'講俾 '+room.name+' 聽':'想我做乜？';document.getElementById('say').hidden=!to;document.body.classList.toggle('talking',!!to);ruleBar()}
// 規矩：… in that box is a rule, not work: instead of 傳 it is saved for one project (the one whose box this is, else the
// one they spoke of last) or for all.
const RULE=/^\s*規矩\s*[:：]\s*(\S[\s\S]*)$/;let ruleHtml='';
function ruleBar(){const bar=document.getElementById('rule'),rule=!!box&&RULE.test(document.getElementById('words').value),had=(data.talk||[]).filter(e=>e.kind==='say').pop();
const room=box!=='talk'?box.slice(2):(data.rooms.find(r=>had&&r.name===had.project)||data.rooms[0]||{}).name;
bar.hidden=!rule;document.getElementById('send').hidden=rule;
const html=rule?'<span>邊度要跟？</span>'+(room?'<button class="b no" data-rule="one" data-room="'+esc(room)+'">淨係 '+esc(room)+'</button>':'')+'<button class="b no" data-rule="all">所有項目</button>':'';
if(ruleHtml!==html)bar.innerHTML=ruleHtml=html}
async function saveRule(b){const i=document.getElementById('words'),m=RULE.exec(i.value),to=box;if(!m||busy)return;busy=true;const off=x=>document.querySelectorAll('button[data-rule]').forEach(e=>{e.disabled=x});off(true);
try{await post('/api/rule',{text:m[1],scope:b.dataset.rule,project:b.dataset.room});busy=false;if(box===to)i.value='';drafts['say:'+to]='';tab='talk';open=null;draw();load()}catch(x){busy=false;off(false);alert(x.message)}}
function draw(){stale=false;shown={};if(editing!==open)editing=null;memPlace();libPlace();const q=queue();topKey=((tab==='talk'?toAllow(q):q[0])||{}).k||'';document.getElementById('date').textContent=new Date(data.at).toLocaleDateString('zh-HK',{month:'long',day:'numeric',weekday:'short'})+' · 今日';setLive();
document.querySelectorAll('.nav button').forEach(b=>b.classList.toggle('on',b.dataset.tab===tab));
sayBox();
document.getElementById('main').innerHTML=tab==='today'?today(q):tab==='talk'?talk(q):projects();
if(tab==='talk'){const last=(data.talk||[]).slice(-1)[0],mark=(last?last.id:0)+':'+q.length;if(mark!==seen){seen=mark;window.scrollTo(0,document.body.scrollHeight)}}}
const pics=e=>(e.files||[]).map(f=>{const u=esc('/api/file?id='+encodeURIComponent(f.id)+'&t='+encodeURIComponent(T));return '<a class="pic" href="'+u+'" target="_blank" rel="noopener noreferrer">'+(f.picture?'<img loading="lazy" alt="'+esc(f.name)+'" src="'+u+'">':'📎 '+esc(f.name))+'</a>'}).join('');
// The one card under the Talk thread.
const toAllow=q=>q.find(y=>y.a&&y.kind!=='rule')||q.find(y=>y.a);
function talk(q){document.getElementById('head').textContent='對話';const t=data.talk||[];
const when=ms=>new Date(ms).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
let h=t.length?t.map(e=>'<div class="bub '+(e.from==='me'?'me':e.kind==='news'?'it news':'it')+'">'+esc(e.text)+pics(e)+'<div class="proj">'+when(e.at)+'</div></div>').join(''):'<div class="bub it">想我做乜就打低。我會話你知交咗俾邊個，做完覆你。</div>';
const end=t.filter(e=>e.kind!=='news').pop();if(end&&end.from==='me'&&Date.now()-end.at<95000)h+='<div class="bub it">諗緊…</div>';
const x=toAllow(q);if(x)h+='<div class="q">要你批</div>'+card(x.r,x.a);return h}
async function send(){const i=document.getElementById('words'),text=i.value.trim();if(!text||RULE.test(text))return;if(text.length>MOST){alert(TOO_LONG);return}const b=document.getElementById('send'),to=box;b.disabled=true;
try{await post('/api/say',to==='talk'?{text}:{text,project:to.slice(2)});if(box===to)i.value='';drafts['say:'+to]='';if(to!=='talk'){tab='talk';open=null;draw()}load()}catch(x){alert(x.message)}b.disabled=false}
document.getElementById('send').addEventListener('click',send);document.getElementById('words').addEventListener('input',ruleBar);document.getElementById('words').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing)send()});
function today(q){const missed=data.rooms.reduce((n,r)=>n+r.missed.length,0),w=data.rooms.reduce((n,r)=>n+r.project.activity.working,0),lateN=data.rooms.reduce((n,r)=>n+(r.project.late||r.project.groups.late).length,0);
document.getElementById('head').textContent=(lateN?lateN+' 個里程碑落後，':'')+(q.length?'有 '+q.length+' 件事等你。':'冇嘢等你。');
let h=w?'<div class="doing" style="margin:0"><i></i><div>'+w+' 個 chat 做緊嘢</div></div>':'';
if(note)h+='<div class="q">你啱啱答咗</div><div class="card next"><div class="ask">'+esc((/^⚠️/.test(note.line)?'':'✓ ')+note.line)+'</div>'+(note.stays?'<div class="btns"><button class="b" data-ok="1">知道</button></div>':'')+'</div>';
else if(q.length){h+='<div class="q">你下一件要做嘅 · 1 / '+q.length+'</div>'+(q[0].a?card(q[0].r,q[0].a):waitCard(q[0]));if(q.length>1)h+='<details><summary>之後仲有 '+(q.length-1)+' 件</summary><div class="card" style="margin-top:8px">'+q.slice(1,9).map(x=>'<div class="row"><div class="g"><span class="tag t-'+x.kind+'">'+kindName(x.kind)+'</span><span class="proj">'+esc(x.r.name)+'</span><span class="clip">'+esc(x.a?x.a.title:x.w.text)+'</span></div></div>').join('')+(q.length>9?'<div class="p">仲有 '+(q.length-9)+' 件未列出。</div>':'')+'</div></details>'}
const wk=data.rooms.flatMap(r=>r.project.working.map(c=>({...c,room:r.name})));
h+='<div class="q">佢哋而家做緊乜</div><div class="card">'+(wk.length?wk.slice(0,6).map(c=>'<div class="doing" style="margin-top:0"><i></i><div><b>'+esc(c.title)+'</b><div class="proj">'+(c.doing?esc(c.doing)+' · ':'')+ago(c.agoMs)+'</div>'+stopBtn(c)+'</div></div>').join('<div style="height:8px"></div>')+(wk.length>6?'<div class="p">仲有 '+(wk.length-6)+' 個</div>':''):'<div class="p">而家冇 chat 做緊嘢。</div>')+'</div>';
const rem=data.reminders||[],remRow=x=>'<div class="row"><div class="g"><div class="clip mem">'+esc(x.words)+'</div><div class="proj">'+esc(x.when)+(x.project?' · '+esc(x.project):'')+'</div></div><button class="b no mini" data-rem="'+esc(x.id)+'">唔使</button></div>';
if(rem.length)h+='<div class="q">之後會提你</div><div class="card">'+rem.slice(0,5).map(remRow).join('')+(rem.length>5?'<details><summary>仲有 '+(rem.length-5)+' 個</summary>'+rem.slice(5).map(remRow).join('')+'</details>':'')+'</div>';
const ways=data.rooms.flatMap(r=>r.approvals.filter(a=>a.way).map(a=>'<div class="card" style="margin-bottom:10px"><div class="mem">'+esc(a.title)+'</div><div class="proj">'+esc(r.name)+'</div><div class="btns"><button class="b" data-y="1" data-d="'+esc(a.dir)+'" data-i="'+esc(a.id)+'">記低</button><button class="b no" data-y="0" data-d="'+esc(a.dir)+'" data-i="'+esc(a.id)+'">唔要</button></div><div class="err"></div></div>'));
if(ways.length)h+='<div class="q">💡 有做法想記低，得閒先睇</div>'+ways.join('');
if(missed)h+='<details><summary>今個星期有 '+missed+' 個請求冇人睇就過期</summary><div class="card" style="margin-top:8px">'+data.rooms.flatMap(r=>r.missed.map(m=>'<div class="row"><div class="g">'+esc(m.title)+'<div class="proj">'+esc(m.who)+' · 仲要嘅話叫個 chat 再問</div></div></div>')).join('')+'</div></details>';
return h}
function projects(){const rooms=data.rooms,at=open!==null&&rooms.find(r=>r.name===open);if(at)return lib.book?bookPage():detail(at);open=null;
document.getElementById('head').textContent=rooms.length?rooms.length+' 個項目':'未有項目';
return '<div class="q">關於我</div><div id="about">'+aboutMe()+'</div><div class="q">每個做到邊</div>'+(rooms.length?rooms.map(r=>{const g=r.project.goal,a=r.project.activity,n=asked(r).length+(r.waiting||[]).length;return '<div class="card link" data-open="'+esc(r.name)+'" style="margin-bottom:10px"><div class="row" style="border:0;padding:0"><div class="g"><b>'+esc(r.name)+'</b>'+aboutLine(r)+(g?'<div class="bar"><b style="width:'+Math.max(0,Math.min(100,g.pct))+'%"></b></div><div class="proj">'+g.total+' 項檢查完成 '+g.done+' 項</div>':'<div class="proj">未有目標</div>')+'<div class="proj">'+a.working+' 個做緊 · 今日 '+a.today+' 個郁過'+(n?' · '+n+' 件等你':'')+(r.ideas?' · 💡 '+r.ideas+' 個建議':'')+'</div></div>'+(g?'<span class="pct">'+g.pct+'%</span>':'')+'</div></div>'}).join(''):'<div class="card">呢部機未有 War Room。</div>')+memBox()}
// What is remembered: in the project on screen, or (name '') what all projects share, with what the founder wrote about
// themselves. The live stream does not carry it: it is read when it is opened, searched or changed, and drawn by itself,
// so the search box keeps the keyboard. name null: this screen shows no memory.
let mem={name:null};
function memPlace(){const here=tab!=='projects'?null:data.rooms.some(r=>r.name===open)?open:'';if(mem.name===here)return;mem={name:here,open:false,q:'',view:null,err:'',writing:false};if(here==='')loadMem()}
async function loadMem(){const m=mem,q=m.q,mine=()=>mem===m&&m.q===q;
try{let r;try{r=await fetch('/api/memory?t='+encodeURIComponent(T)+(m.name?'&project='+encodeURIComponent(m.name):'')+(q?'&q='+encodeURIComponent(q):''))}catch{throw new Error('載入唔到。睇下部電話有冇網絡，同埋部 Mac 有冇開住。')}
const j=await r.json();if(!r.ok)throw new Error(j.error||'載入唔到。');if(!mine())return;m.view=j;m.err=''}catch(x){if(!mine())return;m.err=x.message}
memDraw()}
function memDraw(){const l=document.getElementById('memlist'),a=document.getElementById('about');if(l)l.innerHTML=memList();if(a&&!mem.writing)a.innerHTML=aboutMe()}
function aboutMe(){const v=mem.view,t=v&&v.about||'';
if(mem.writing)return '<div class="card"><div class="p">你係邊個、做緊乜、鍾意人點做嘢。每個 chat 一開始都會睇。</div><div class="own"><textarea rows="8" data-w="about">'+esc('about' in drafts?drafts.about:t)+'</textarea></div><div class="btns"><button class="b" data-mem="save">記低</button><button class="b no" data-mem="close">取消</button></div><div class="err"></div></div>';
return '<div class="card"><div class="row" style="border:0;padding:0"><div class="g clip mem">'+(t?esc(t):'<span class="proj">'+esc(v?'未寫。寫低你係邊個，每個 chat 都會睇。':mem.err||'載入緊…')+'</span>')+'</div>'+(v?'<button class="b no" style="flex:none" data-mem="write" aria-label="改關於我">✏️</button>':'')+'</div></div>'}
function memBox(){return '<button class="back" style="margin-top:14px" data-mem="toggle">'+(mem.open?'▾':'▸')+' 記住咗啲乜'+(mem.name?'':'（所有項目共用）')+'</button>'+(mem.open?'<div class="card"><input class="find" type="search" data-find="1" placeholder="搵…" autocomplete="off" enterkeyhint="search" value="'+esc(mem.q)+'"><div id="memlist">'+memList()+'</div></div>':'')}
function memList(){const v=mem.view,err=mem.err?'<div class="err">'+esc(mem.err)+'</div>':'';if(!v||!v.items)return err||'<div class="p">載入緊…</div>';
const b=(x,status,text)=>'<button class="b no mini" data-mem="'+status+'" data-dir="'+esc(x.dir)+'" data-id="'+esc(x.id)+'">'+text+'</button>';
const row=(x,buttons)=>'<div class="row"><div class="g mem">'+(x.text.length>160?'<div class="clip">'+esc(x.text)+'</div><details><summary>睇晒</summary>'+esc(x.text)+'</details>':esc(x.text))+(x.how?'<div class="proj">點做完：'+esc(x.how)+'</div>':'')+'<div class="proj">'+[x.removed,x.kind,x.who,x.date,x.times>1?'出現咗 '+x.times+' 次':'',x.old?'舊嘢':''].filter(Boolean).map(esc).join(' · ')+'</div></div>'+buttons+'</div>';
return err+(v.items.length?v.items.map(x=>row(x,(x.ticks?b(x,'done','做完'):'')+b(x,'forgotten','唔要'))).join(''):'<div class="p">'+(mem.q.trim()?'搵唔到。':'未記住任何嘢。')+'</div>')+(v.more?'<div class="p">仲有 '+v.more+' 樣，用上面個格搵。</div>':'')
+(v.removed.length?'<div class="q">最近移走咗嘅</div>'+v.removed.map(x=>row(x,x.back?b(x,'active','復原'):'')).join(''):'')}
async function memButton(b){const how=b.dataset.mem,m=mem;
if(how==='toggle'){mem.open=!mem.open;draw();if(mem.open)loadMem();return}
if(how==='write'){mem.writing=true;draw();return}
if(how==='close'){mem.writing=false;delete drafts.about;draw();return}
b.disabled=true;
if(how==='save'){const card=b.closest('.card'),text=card.querySelector('textarea').value.trim();busy=true;
try{await post('/api/profile',{text});busy=false;delete drafts.about;m.writing=false;if(m.view)m.view.about=text;draw();load()}catch(x){busy=false;b.disabled=false;card.querySelector('.err').textContent=x.message}return}
try{await post('/api/memory',{dir:b.dataset.dir,id:b.dataset.id,status:how});m.err=''}catch(x){b.disabled=false;if(mem===m){m.err=x.message;memDraw()}return}
if(mem===m)loadMem()}
// The project's shelf and tools, the same for every project (library.mjs). Read when the project is opened, like the
// memory. A document open for reading stays as it is: updates wait until it is closed (redraw).
let lib={name:null};
function libPlace(){const here=tab==='projects'&&data.rooms.some(r=>r.name===open)?open:null;if(lib.name===here)return;lib={name:here,view:null,err:'',cats:{},book:null,at:0};if(here)loadLib()}
async function getJson(path){let r;try{r=await fetch(path+'&t='+encodeURIComponent(T))}catch{throw new Error('載入唔到。睇下部電話有冇網絡，同埋部 Mac 有冇開住。')}const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'載入唔到。');return j}
async function loadLib(){const l=lib;try{const v=await getJson('/api/library?project='+encodeURIComponent(l.name));l.view=v;l.err=''}catch(x){l.err=x.message}if(lib===l)libDraw()}
function libDraw(){const e=document.getElementById('lib');if(e&&!armed)e.innerHTML=libBox()}
function libBox(){const v=lib.view,err=lib.err?'<div class="err">'+esc(lib.err)+'</div>':'';if(!v||!v.shelf)return err;
const cats=[...new Set(v.shelf.map(b=>b.category))],study=(v.study||[]).map(s=>'<div class="p">學習：讀咗 '+s.read+' / '+s.total+'</div><div class="bar"><b style="width:'+Math.round(s.read/Math.max(1,s.total)*100)+'%"></b></div>').join('');
return err+((v.ideas||[]).length?'<div class="q">💡 建議</div>'+v.ideas.map(ideaCard).join(''):'')+(v.tools.length?'<div class="q">工具</div>'+v.tools.map(toolCard).join(''):'')
+(v.shelf.length?'<div class="q">儲物室 · '+v.shelf.length+'</div><div class="card">'+study+cats.map((c,i)=>{const list=v.shelf.filter(b=>b.category===c),on=!!lib.cats[c];return '<button class="cat" data-cat="'+i+'"><span class="g">'+(on?'▾ ':'▸ ')+esc(c)+'</span><span class="n">'+list.length+' 份</span></button>'+(on?list.map(b=>'<div class="row link" data-book="'+esc(b.id)+'" data-dir="'+esc(b.dir)+'"><div class="g">'+esc(b.title)+'</div>'+(b.read?'<span class="n">✓ 讀咗</span>':'<span class="n">›</span>')+'</div>').join(''):'')}).join('')+'</div>':'')}
function ideaCard(x){const s=x.kind==='skill',b=(how,text,cls)=>'<button class="b'+(cls||'')+'" data-idea="'+how+'" data-kind="'+x.kind+'" data-id="'+esc(x.id)+'" data-dir="'+esc(x.dir)+'">'+text+'</button>';
return '<div class="card" style="margin-bottom:10px"><b>'+(s?'裝 skill：':'')+esc(x.title)+'</b>'+(x.why?'<div class="p">'+(s?'用嚟做：':'')+esc(x.why)+'</div>':'')+(s?'<div class="p">第三方寫嘅，裝咗所有 agent 都會跟。<a href="'+esc(x.url)+'" target="_blank" rel="noopener noreferrer" style="color:var(--acc)">'+esc(x.source)+'</a>'+(x.known?' · 知名發佈者':'')+(x.stars?' · ⭐ '+x.stars:'')+'</div>':'')
+(x.status==='installing'?'<div class="p">裝緊…</div>':(x.status==='failed'?'<div class="p late">裝唔到。</div>':'')+'<div class="btns">'+b('yes',s?(x.status==='failed'?'再試':'裝'):'整俾我')+(x.status==='failed'?'':b('no','唔要',' no'))+'</div>')+'<div class="err"></div></div>'}
async function ideaButton(b){const l=lib,yes=b.dataset.idea==='yes',skill=b.dataset.kind==='skill';if(busy)return;if(yes&&skill&&!sure(b,'再撳一次先裝'))return;
busy=true;b.disabled=true;try{const j=await post('/api/idea',{dir:b.dataset.dir,kind:b.dataset.kind,id:b.dataset.id,yes});busy=false;if(yes)b.closest('.card').innerHTML='<div class="p">✓ '+esc(j.line)+'</div>';if(lib===l)setTimeout(()=>{if(lib===l)loadLib()},yes?4000:0)}catch(x){busy=false;b.disabled=false;b.closest('.card').querySelector('.err').textContent=x.message}}
// The second tap of a yes: true when this is it.
function sure(b,ask){if(armed===b){armed=null;return true}if(armed){armed.textContent=armed.dataset.l;armed.classList.remove('armed')}const label=b.textContent;armed=b;b.dataset.l=label;b.textContent=ask;b.classList.add('armed');setTimeout(()=>{if(armed===b){armed=null;b.textContent=label;b.classList.remove('armed')}},6000);return false}
function toolCard(t){const b=(how,text,cls)=>'<button class="b'+(cls||'')+'" data-tool="'+how+'" data-name="'+esc(t.name)+'" data-dir="'+esc(t.dir)+'">'+text+'</button>';
const open_=!t.url?'':!lib.view.here?'<div class="p">呢個工具要喺 Mac 度開。</div>':t.up?'<div class="btns"><a class="b" href="'+esc(t.url)+'" target="_blank" rel="noopener noreferrer">打開</a></div>':t.canStart?'<div class="btns">'+b('start','開動')+'</div>':'<div class="p">而家未開住。</div>';
return '<div class="card" style="margin-bottom:10px"><b>'+esc(t.title)+'</b>'+(t.purpose?'<div class="p">'+esc(t.purpose)+'</div>':'')
+(t.active?(t.waiting.length?'<details><summary>有 '+t.waiting.length+' 樣等緊</summary>'+t.waiting.map(w=>'<div class="p">'+esc(w)+'</div>').join('')+'</details>':'')+(t.failed?'<div class="p late">查唔到有冇嘢等緊。</div>':'')+open_
:'<div class="p">'+(t.off?'熄咗。':'未批准。批准咗先會用得。')+'</div><details><summary>佢會行乜</summary><code>'+esc([...t.runs,t.url].filter(Boolean).join('\n'))+'</code></details><div class="btns">'+b('on',t.off?'開返':'批准')+'</div>')
+(t.active?'<button class="all" data-tool="off" data-name="'+esc(t.name)+'" data-dir="'+esc(t.dir)+'">熄咗佢</button>':'')+'<div class="err"></div></div>'}
// Approving takes a second tap, like every other yes. What was drawn is what is approved (mark).
async function toolButton(b){const l=lib,how=b.dataset.tool,t=l.view.tools.find(x=>x.name===b.dataset.name&&x.dir===b.dataset.dir);if(!t||busy)return;
if(how==='on'&&!sure(b,'再撳一次先批准'))return;
busy=true;b.disabled=true;if(how==='start')b.textContent='開緊…';
try{await post('/api/tool',{dir:t.dir,name:t.name,how,mark:t.mark});busy=false;if(lib===l)loadLib()}catch(x){busy=false;b.disabled=false;if(how==='start')b.textContent='開動';b.closest('.card').querySelector('.err').textContent=x.message}}
async function openBook(b){const l=lib;try{const v=await getJson('/api/book?dir='+encodeURIComponent(b.dataset.dir)+'&id='+encodeURIComponent(b.dataset.book));if(lib!==l)return;l.at=window.scrollY||0;l.book={...v,dir:b.dataset.dir};draw();window.scrollTo(0,0)}catch(x){if(lib===l){l.err=x.message;libDraw()}}}
function closeBook(){const at=lib.at;lib.book=null;draw();window.scrollTo(0,at)}
// v.html is made by the Mac from the file, with everything in it escaped (shelf.mjs).
function bookPage(){const v=lib.book;document.getElementById('head').textContent=v.title;
return '<button class="back" data-shut="1">‹ 儲物室</button><div class="proj">'+esc(v.category)+'</div><div class="md">'+v.html+'</div><div class="btns"><button class="b'+(v.read?' no':'')+'" data-read="1">'+(v.read?'✓ 讀咗，撳一下取消':'我讀完喇')+'</button></div><div class="err" id="bookerr"></div><button class="back" data-shut="1">‹ 儲物室</button>'}
async function readButton(b){const l=lib,v=l.book;b.disabled=true;try{const j=await post('/api/book',{dir:v.dir,id:v.id,read:!v.read});v.read=j.read;if(lib===l){const y=window.scrollY||0;draw();window.scrollTo(0,y);loadLib()}}catch(x){b.disabled=false;document.getElementById('bookerr').textContent=x.message}}
// What the project is, in one line. On its own view the founder can write it (editing: the project whose line is open).
const guessed=c=>c.guess?' <span class="n">（估嘅）</span>':'';
function aboutLine(r){const c=r.project.card;return c?'<div class="proj">'+esc(c.what)+guessed(c)+'</div>':''}
function aboutCard(r){const own=r.project.card,g=r.project.goal,k='card:'+r.name,c=own&&!(own.guess&&g&&own.what===g.title)?own:null; // the goal stands right below
if(editing===r.name)return '<div class="card" style="margin-bottom:10px"><div class="p">呢個項目係乜？一句講晒。</div><div class="own"><textarea rows="3" data-w="'+esc(k)+'">'+esc(k in drafts?drafts[k]:c?c.what:'')+'</textarea></div><div class="btns"><button class="b" data-card="save">記低</button><button class="b no" data-card="close">取消</button></div><div class="err"></div></div>';
return '<div class="card" style="margin-bottom:10px"><div class="row" style="border:0;padding:0"><div class="g">'+(c?esc(c.what)+guessed(c):'<span class="proj">未有介紹</span>')+'</div><button class="b no" style="flex:none" data-card="edit" aria-label="改介紹">✏️</button></div></div>'}
async function cardButton(b){const name=open,k='card:'+name,how=b.dataset.card;if(busy)return;
if(how==='edit'){editing=name;draw();return}
if(how==='close'){editing=null;delete drafts[k];draw();return}
const card=b.closest('.card'),text=card.querySelector('textarea').value.trim();busy=true;b.disabled=true;
try{await post('/api/card',{project:name,text});busy=false;delete drafts[k];editing=null;const r=data.rooms.find(x=>x.name===name);if(r)r.project.card={what:text,by:'founder'};draw();load()}catch(x){busy=false;b.disabled=false;card.querySelector('.err').textContent=x.message}}
function detail(r){const g=r.project.goal,a=r.project.activity,P=r.project;
document.getElementById('head').textContent=r.name;
const ms=(title,list,cls)=>list.length?'<div class="q">'+title+' · '+list.length+'</div><div class="card">'+list.map(m=>'<div class="row" style="display:block"><div style="display:flex;gap:8px;align-items:baseline"><div class="g">'+esc(m.title)+'</div><span class="n">'+m.pct+'%</span></div><div class="bar"><b style="width:'+Math.max(0,Math.min(100,m.pct))+'%"></b></div><div class="proj">'+(m.due?esc(m.due)+' 到期':'冇日期')+(m.late?' · <span class="late">落後</span>':'')+'</div>'+doingRows(m.chats)+'</div>').join('')+'</div>':'';
const rest=(P.late||[]).filter(m=>m.other),soon=P.soon||[],bad=P.failing||[],stuck=(r.waiting||[]).filter(w=>w.kind==='task');
const inDays=n=>n<=0?'今日':n===1?'聽日':n+'日後';
const alerts=soon.map(m=>'<div class="row">⏰ '+inDays(m.days)+'到期：'+esc(m.title)+'</div>').concat(stuck.map(w=>'<div class="row">🛑 卡住咗：'+esc(w.title||w.who)+'</div>'),bad.map(t=>'<div class="row">🔁 定時工作連續失敗：'+esc(t)+'</div>')).join('');
return '<button class="back" data-back="1">‹ 項目</button>'+aboutCard(r)+(g?'<div class="card"><div class="row" style="border:0;padding:0"><div class="g">'+esc(g.title)+'<div class="bar"><b style="width:'+Math.max(0,Math.min(100,g.pct))+'%"></b></div><div class="proj">'+g.total+' 項檢查完成 '+g.done+' 項 · '+a.working+' 個 chat 做緊</div></div><span class="pct">'+g.pct+'%</span></div></div>':'<div class="card"><div class="p">未有目標。'+a.working+' 個 chat 做緊。</div></div>')
+'<div id="lib">'+libBox()+'</div>'+(alerts?'<div class="q">要留意</div><div class="card">'+alerts+'</div>':'')+ms('而家做緊',P.groups.working)+ms('落後',P.groups.late)+(rest.length?'<div class="q">其他目標落後 · '+rest.length+'</div><div class="card">'+rest.map(m=>'<div class="row" style="display:block">'+esc(m.title)+'<div class="proj">'+esc(m.due)+' 到期 · <span class="late">落後</span></div></div>').join('')+'</div>':'')+ms('之後',P.groups.next)+(P.other.length?'<div class="q">其他做緊嘅嘢 · '+P.other.length+'</div><div class="card">'+doingRows(P.other)+'</div>':'')+ms('已完成',P.groups.done)+memBox()}
// A question or a new goal. What is agreed to is what was drawn here (shown), also when something newer came in.
function waitCard(x){const w=x.w,k=esc(x.k),goal=w.kind==='goal';shown[x.k]=w;
const b=(how,text,cls)=>'<button class="b'+(cls||'')+'" data-w="'+k+'" data-do="'+how+'">'+text+'</button>';
const meta=[w.who?esc(w.who)+(goal||w.kind==='task'?'':' 問'):'',w.count>1?'問咗 '+w.count+' 次':'',w.atMs?ago(w.atMs):''].filter(Boolean).join(' · ');
const rec=goal?(CHOICES[w.recommendation]?'<b>'+CHOICES[w.recommendation]+'</b>'+(w.reason?'，因為 '+esc(w.reason):''):''):w.suggested?'<b>'+esc(w.suggested)+'</b>':'';
return '<div class="card next"><span class="tag t-'+x.kind+'">'+kindName(x.kind)+'</span><span class="proj">'+esc(x.r.name)+'</span><h2 class="ask'+(String(w.text).length>120?' long':'')+'">'+esc(w.text)+'</h2>'
+(goal&&w.suggested?'<div class="p">改良版：<b>'+esc(w.suggested)+'</b></div>':'')+(rec?'<div class="p ask">建議：'+rec+'</div>':'')+'<div class="p" style="font-size:12px;margin-top:6px">'+meta+'</div>'
+(goal?'<div class="btns two">'+Object.keys(CHOICES).filter(c=>c!=='improve'||w.suggested||w.recommendation==='improve').map(c=>b(c,CHOICES[c],c===w.recommendation?'':' no')).join('')+'</div>'
:(w.suggested?'<div class="btns">'+b('sug','照建議')+'</div>':'')+'<div class="own"><textarea rows="2" data-w="'+k+'" placeholder="自己答…">'+esc(drafts[x.k])+'</textarea>'+b('send','傳',w.suggested?' no':'')+'</div>')
+'<div class="err"></div><button class="skip" data-later="'+k+'">跳過，睇下一件</button></div>'}
async function settle(b){const k=b.dataset.w,w=shown[k],how=b.dataset.do,card=b.closest('.card'),area=card.querySelector('textarea'),err=card.querySelector('.err'),goal=w.kind==='goal',text=goal?'':how==='sug'?w.suggested:area.value.trim();
err.textContent=goal||text?text.length>MOST?TOO_LONG:'':'未打字。';if(err.textContent)return;
const off=x=>card.querySelectorAll('button').forEach(e=>{e.disabled=x});busy=true;off(true);
try{const j=await (goal?post('/api/goal',{dir:w.dir,id:w.id,choice:how,mark:w.mark}):post('/api/answer',{dir:w.dir,kind:w.kind,id:w.id,text}));busy=false;delete drafts[k];
data.rooms.forEach(r=>{r.waiting=(r.waiting||[]).filter(x=>x.key+x.dir!==k)});
// A short line goes by itself; one that asks something of the founder stays until they have read it.
const mine=note={line:j.line||'交咗。',stays:String(j.line).length>20};if(!mine.stays)setTimeout(()=>{if(note===mine){note=null;redraw()}},2500);draw();load()}catch(x){busy=false;off(false);err.textContent=x.message}}
function card(r,a){const k=a.id+'@'+a.dir,key=esc(k);const risk=a.kind==='delete'||a.askedBy==='guard'?'':(a.risks||[]).map(x=>'<div class="p"><b>'+esc(x)+'</b></div>').join('');
const meta=[esc(a.who),a.times>1?'問咗 '+a.times+' 次':'',a.askedMs?ago(a.askedMs):'',a.expiresMs?left(a.expiresMs):''].filter(Boolean).join(' · ');
let items='';if(a.kind==='delete'){const t=ticks[k]||(ticks[k]={});items='<div class="p" style="margin-top:8px">剔你准刪嘅，其他會留低。刪之前會留副本。</div><button class="all" data-all="'+key+'">全部剔</button><div class="items">'+a.items.map((x,i)=>'<label class="item"><input type="checkbox" data-k="'+key+'" data-n="'+i+'"'+(t[i]?' checked':'')+'><div><div class="path">'+esc(x.show||x.path)+(x.kind==='folder'?'/':'')+'</div><div class="s">'+esc(x.kind==='missing'?'而家唔喺度':x.kind==='pattern'?'符合嘅全部':(x.kind==='folder'?'資料夾':'檔案')+(x.size?' · '+x.size:''))+'</div></div></label>').join('')+'</div>'}
const yes=a.kind==='delete'?'<button class="b del" data-y="1" data-d="'+esc(a.dir)+'" data-i="'+esc(a.id)+'">刪剔咗嘅</button>':'<button class="b" data-y="1" data-d="'+esc(a.dir)+'" data-i="'+esc(a.id)+'">批准</button>';
return '<div class="card next"><span class="tag t-'+a.kind+'">'+kindName(a.kind)+'</span><span class="proj">'+esc(r.name)+'</span>'+(String(a.title).length>90?'<h2 class="clip">'+esc(a.title)+'</h2><details><summary>睇晒</summary><div class="p">'+esc(a.title)+'</div></details>':'<h2>'+esc(a.title||'一個請求')+'</h2>')+(a.says&&a.kind!=='rule'?'<div class="p">'+esc(a.says)+'</div>':'')+risk+'<div class="p" style="font-size:12px;margin-top:6px">'+meta+'</div>'+items+(a.command?'<details><summary>睇指令</summary><code>'+esc(a.command)+'</code></details>':'')+'<div class="btns">'+yes+'<button class="b no" data-y="0" data-d="'+esc(a.dir)+'" data-i="'+esc(a.id)+'">拒絕</button><button class="b later" data-later="'+esc(a.id+a.dir)+'">遲啲</button></div><div class="err"></div></div>'}
document.addEventListener('change',e=>{const c=e.target.closest('input[data-k]');if(!c)return;(ticks[c.dataset.k]||(ticks[c.dataset.k]={}))[c.dataset.n]=c.checked});
document.addEventListener('input',e=>{const t=e.target.closest('textarea[data-w]');if(t){drafts[t.dataset.w]=t.value;return}
const f=e.target.closest('input[data-find]');if(f){const m=mem,q=m.q=f.value;setTimeout(()=>{if(mem===m&&m.q===q)loadMem()},300)}});
// The words are out of the way: draw what came in meanwhile. A moment later, or a tap on a button would lose its button.
document.addEventListener('focusout',()=>setTimeout(()=>{if(stale)redraw()},400));
document.addEventListener('click',async e=>{
if(Date.now()-turned<700&&e.target.closest('.card.next button'))return;
const rb=e.target.closest('button[data-rule]');if(rb){saveRule(rb);return}
const mb=e.target.closest('button[data-mem]');if(mb){memButton(mb);return}
if(e.target.closest('button[data-shut]')){closeBook();return}
const rd=e.target.closest('button[data-read]');if(rd){readButton(rd);return}
const ib=e.target.closest('button[data-idea]');if(ib){ideaButton(ib);return}
const tl=e.target.closest('button[data-tool]');if(tl){toolButton(tl);return}
const ct=e.target.closest('button[data-cat]');if(ct){const c=[...new Set(lib.view.shelf.map(b=>b.category))][ct.dataset.cat];lib.cats[c]=!lib.cats[c];libDraw();return}
const bk=e.target.closest('[data-book]');if(bk){openBook(bk);return}
const cb=e.target.closest('button[data-card]');if(cb){cardButton(cb);return}
const wb=e.target.closest('button[data-do]');if(wb){settle(wb);return}
if(e.target.closest('button[data-ok]')){note=null;draw();return}
const sb=e.target.closest('button[data-stop]');if(sb){stop(sb);return}
const db=e.target.closest('button[data-rem]');if(db){dropReminder(db);return}
const nav=e.target.closest('button[data-tab]');if(nav){tab=nav.dataset.tab;open=null;lib.book=null;seen='';window.scrollTo(0,0);if(data)draw();return}
const op=e.target.closest('[data-open]');if(op){open=op.dataset.open;tab='projects';draw();window.scrollTo(0,0);return}
if(e.target.closest('button[data-back]')){open=null;draw();return}
const all=e.target.closest('button[data-all]');if(all){const t=ticks[all.dataset.all]||(ticks[all.dataset.all]={});document.querySelectorAll('input[data-k="'+CSS.escape(all.dataset.all)+'"]').forEach(c=>{c.checked=true;t[c.dataset.n]=true});return}
const lt=e.target.closest('button[data-later]');if(lt){later=later.filter(x=>x!==lt.dataset.later);later.push(lt.dataset.later);armed=null;draw();return}
const b=e.target.closest('button[data-i]');if(!b)return;const yes=b.dataset.y==='1';let items;
if(yes&&b.classList.contains('del')){const q=queue().find(x=>x.a&&x.a.id===b.dataset.i&&x.a.dir===b.dataset.d);if(!q)return load();const t=ticks[q.a.id+'@'+q.a.dir]||{};items=q.a.items.filter((x,i)=>t[i]).map(x=>x.path);if(!items.length){b.closest('.card').querySelector('.err').textContent='至少剔一樣，或者撳拒絕。';return}}
const label=b.textContent;if(yes&&armed!==b){if(armed){armed.textContent=armed.dataset.l;armed.classList.remove('armed')}armed=b;b.dataset.l=label;b.textContent=items?'再撳一次：刪 '+items.length+' 樣':'再撳一次先批准';b.classList.add('armed');setTimeout(()=>{if(armed===b){armed=null;b.textContent=label;b.classList.remove('armed')}},6000);return}
armed=null;busy=true;b.disabled=true;try{await post('/api/decide',{dir:b.dataset.d,id:b.dataset.i,yes,items});busy=false;load()}catch(x){busy=false;b.disabled=false;b.closest('.card').querySelector('.err').textContent=x.message}});
load();connect();setInterval(()=>{if(!liveOk)load()},15000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)load()});
</script></body></html>`;
