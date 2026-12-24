// War room page rendered from the store. Main tab = what matters today; Details tab = everything else.
// Works as a plain file (answers become copyable commands) or through `war-room serve` (answers save instantly).
import { goalMark } from './answers.mjs';
import { projectName } from './brain.mjs';
import { secretaryReady } from './secretary.mjs';
import { readThread } from './talk.mjs';
import { starterRules } from './starter-rules.mjs';
import { now } from './store.mjs';
import { recipes, runStatus, stoppedWorkers } from './agents.mjs';
import { markdownToHtml, readShelfItem } from './shelf.mjs';
import { ensureToday, expireApprovals, studyProgress } from './tools.mjs';
import { addonList } from './addons.mjs';
import { explainApproval } from './explain.mjs';
import { standingList } from './standing.mjs';
import { address, appLink, chatList, commanderChat, groupAsks, pastDue, stillAsked } from './chats.mjs';
import { blockedOnly, chains, dutyOf, isReady, stepState, toCheck } from './relay.mjs';
import { KNOWN, SKILL, SOURCE, installedSkills, skillUrl } from './skills.mjs';
import path from 'node:path';
import { changedFiles, projectMapSvg, scanProjectCached, teamMapSvg } from './map.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);

// Cap a list at `max` visible rows; the rest folds behind "show more".
function capped(rows, max = 10) {
  if (rows.length <= max) return rows.join('');
  return `${rows.slice(0, max).join('')}<details class="more"><summary>Show ${rows.length - max} more</summary>${rows.slice(max).join('')}</details>`;
}

const shortDay = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

function levelRows(g) {
  const day = now().slice(0, 10);
  return (g.milestones || []).map((m, i) => {
    const done = m.checks.filter((c) => c.verified).length;
    const p = pct(done, m.checks.length);
    const late = m.due && p < 100 && day > m.due;
    const when = m.due ? `<p class="lv-due${late ? ' late' : ''}">${late ? `⚠ Behind · was due ${shortDay(m.due)}` : `${m.start ? `${shortDay(m.start)} → ` : 'Due '}${shortDay(m.due)}`}</p>` : '<p class="lv-due late">No date set</p>';
    return `<div class="lv ${p === 100 ? 'won' : ''}${late ? ' behind' : ''}"><span class="lv-id">L${i + 1}</span><div class="xp"><span style="width:${p}%"></span><em>${esc(m.title)}</em></div><span class="lv-n">${done}/${m.checks.length}</span></div>${p === 100 ? '' : when}`;
  }).join('');
}

// The founder's study bar for a goal: notes read out of topics to learn.
function studyBar(s) {
  const p = pct(s.read, s.total);
  return `<div class="lv study ${p === 100 ? 'won' : ''}"><span class="lv-id">📖</span><div class="xp"><span style="width:${p}%"></span><em>${s.read} of ${s.total} read</em></div><span class="lv-n">${p}%</span></div>${s.written < s.total ? `<p class="boss-sub">${s.total - s.written} note${s.total - s.written > 1 ? 's' : ''} not written yet</p>` : ''}`;
}

function eventText(e) {
  const what = e.event.replace(/_/g, ' ');
  const extra = e.text || e.title || e.reason || e.to ? ` — ${String(e.text || e.title || e.reason || `to ${e.to}`).slice(0, 140)}` : '';
  return `${what} ${e.id || ''}${extra}`;
}

// The founder's bare words. A message from before those were kept apart (m.words) loses the notes the chat gets with
// them, which come on lines of their own.
const FOR_COMMANDER = /^Founder( answered [\w-]+)?: /;
const wordsOf = (m) => m.words ?? (FOR_COMMANDER.test(m.text) ? m.text.replace(FOR_COMMANDER, '').split('\n(')[0] : m.text);

export function renderDashboard(store, { live = false } = {}) {
  try { ensureToday(store); } catch {}
  try { expireApprovals(store); } catch {}
  const cfg = store.config();
  const goals = store.read('goals').filter((g) => g.status !== 'dropped');
  const tasks = store.read('tasks');
  const messages = store.read('messages');
  const memory = store.read('memory');
  const log = store.readLog(100000).reverse();
  const today = now().slice(0, 10);
  const main = goals.find((g) => g.status === 'active') || goals[0];
  const questions = memory.filter((m) => m.kind === 'question' && m.status === 'active');
  const reports = toCheck(tasks);
  const runs = store.read('runs');
  const running = runs.filter((r) => runStatus(r) === 'running');
  const working = new Set([...tasks.filter((t) => t.status === 'claimed').map((t) => t.agent), ...running.map((r) => r.name)]);
  const debates = store.read('debates');
  const approvals = store.read('approvals').filter((x) => x.status === 'pending');
  const judged = goals.filter((g) => g.status === 'judged');
  const toApprove = approvals.length + judged.length;
  // The founder's real chats (reported by the hooks), and which one is the commander.
  const chats = chatList(store);
  const cmdChat = commanderChat(store);
  const chatsWorking = chats.filter((c) => c.now === 'working' && !c.commander);
  const workingCount = working.size + chatsWorking.length + (cmdChat && chats.find((c) => c.commander)?.now === 'working' ? 1 : 0);

  // ── MAIN TAB ─────────────────────────────────────────
  let goalPanel = '<section class="card"><h2>Main goal</h2><p class="note">No goal yet. Start one with <code>/war-room your goal</code>.</p></section>';
  let todayPanel = '<section class="card"><h2>Today</h2><p class="note">No daily goals set yet.</p></section>';
  let goalPct = 0;
  let todayDone = 0;
  let todayTotal = 0;
  if (main) {
    const checks = (main.milestones || []).flatMap((m) => m.checks);
    const done = checks.filter((c) => c.verified).length;
    goalPct = pct(done, checks.length);
    const items = (main.daily?.[today] || []).map((it) => {
      const t = tasks.find((x) => x.id === it.taskId);
      return { text: it.text, taskId: it.taskId, at: it.at, carried: it.carried, ok: t ? t.status === 'verified' : !!it.done };
    });
    todayTotal = items.length;
    todayDone = items.filter((i) => i.ok).length;
    goalPanel = `<section class="hud goal-panel">
      <div class="panel-k">Main goal</div>
      <div class="boss-top"><span class="boss-name">${esc(main.title)}</span>${main.intake?.byWhen ? `<span class="boss-cd">⏳ ${esc(main.intake.byWhen)}</span>` : ''}</div>
      ${pastDue(main) ? `<p class="lv-due late past-due">⚠ Dates passed (last ${esc(shortDay(pastDue(main)))}). This goal no longer matches the work: tell the commander what you are aiming for now, or that it still stands.</p>` : ''}
      <div class="hp"><span style="width:${goalPct}%"></span></div>
      <div class="boss-sub">${goalPct}% · ${done} of ${checks.length} checks verified</div>
      <div class="panel-k" style="margin-top:20px">Milestones</div>
      ${levelRows(main) || '<p class="boss-sub">No plan yet.</p>'}
      ${main.verdict?.learn?.length ? `<div class="panel-k" style="margin-top:20px">Your study</div>${studyBar(studyProgress(main, store.read('shelf')))}` : ''}
    </section>`;
    todayPanel = `<section class="card today-panel"><div class="card-h"><h2>Today</h2><span class="meta">${todayDone}/${todayTotal} done</span></div>
      <ul class="daily">${items.map((i, n) => (i.taskId
        ? `<li class="${i.ok ? 'ok' : ''}" title="Ticks itself when task ${esc(i.taskId)} is verified"><span class="box">${i.ok ? '✓' : ''}</span><span>${i.at ? `<b class="at">${esc(i.at)}</b> ` : ''}${esc(i.text)} <span class="meta">${esc(i.taskId)}${i.carried ? ' · from yesterday' : ''}</span></span></li>`
        : `<li class="${i.ok ? 'ok' : ''}"><button type="button" class="box tick" data-tick="${n}" data-goal="${esc(main.id)}" data-text="${esc(i.text)}" data-done="${i.ok ? 1 : 0}" aria-label="${i.ok ? 'Mark not done' : 'Mark done'}: ${esc(i.text)}">${i.ok ? '✓' : ''}</button><span>${i.at ? `<b class="at">${esc(i.at)}</b> ` : ''}${esc(i.text)}${i.carried ? ' <span class="meta">from yesterday</span>' : ''}</span></li>`)).join('') || '<li class="none">Nothing left in the plan for today.</li>'}</ul>
      ${main.dailyAuto?.[today] ? '<p class="note">Made by the war room from your plan this morning.</p>' : ''}
      ${items.length && items.every((i) => i.carried && !i.ok) ? '<p class="note late">Everything here is carried over from earlier days: the plan may be out of date.</p>' : ''}
      ${items.some((i) => !i.taskId) ? '<p class="note">Tap a box to tick a goal yourself. Goals linked to a task tick themselves once the task is checked.</p>' : ''}<span class="note out" id="tickOut"></span></section>`;
  }

  // ── The team chart: you → commander → each team member, with what each is doing right now ──
  const team = store.read('team');
  const stopped = new Set(stoppedWorkers(store).map((r) => r.name));
  const names = [...new Set([...team.map((m) => m.name), ...tasks.map((t) => t.agent).filter((a) => a && a !== cfg.commander)])];
  const company = (agent) => recipes()[agent]?.company || '';
  const ago = (msAgo) => (msAgo < 90e3 ? 'just now' : msAgo < 3600e3 ? `${Math.round(msAgo / 60e3)} min ago` : `${Math.round(msAgo / 3600e3)} h ago`);
  const memberState = (name) => {
    const ts = tasks.filter((t) => t.agent === name);
    const duty = dutyOf(store, name);
    const held = ts.find((t) => t.status === 'claimed');
    if (duty && held) return ['working', `Working in ${duty.via || 'its app'}`, held];
    if (duty) return ['duty', `On duty in ${duty.via || 'its app'} · waiting for work`, ts.find((t) => ['open', 'rejected', 'reported'].includes(t.status))];
    const open = ts.find((t) => ['claimed', 'open', 'rejected', 'reported'].includes(t.status));
    const run = runs.filter((r) => r.name === name).pop();
    if (run && runStatus(run) === 'running') return ['working', 'Working', open];
    if (open?.status === 'reported') return ['check', 'Done, being checked', open];
    if (open?.status === 'claimed') return ['working', 'Working on it', open];
    if (stopped.has(name)) return ['stopped', 'Stopped — the commander looks at why', open];
    if (open?.status === 'open' && !isReady(open, tasks)) return ['wait', `Waits for step ${open.after}`, open];
    const holding = blockedOnly(name, tasks);
    if (holding) return ['wait', `Waits for ${holding.agent}: same files`, open];
    if (team.find((x) => x.name === name)?.use === 'app' && open) return ['ready', 'Has work: open its app and say "stand by"', open];
    if (open) return ['ready', 'Has work, not started', open];
    const stuck = ts.find((t) => t.status === 'stuck');
    if (stuck) return ['stopped', 'Stuck: needs a decision', stuck];
    if (ts.length && ts.every((t) => t.status === 'verified')) return ['done', 'All done', null];
    return ['idle', 'Free', null];
  };
  const nodes = names.map((name) => {
    const m = team.find((x) => x.name === name) || { name, role: 'Helper chat' };
    const [state, label, task] = memberState(name);
    const run = runs.filter((r) => r.name === name).pop();
    const use = m.use || run?.agent || 'claude';
    const done = tasks.filter((t) => t.agent === name && t.status === 'verified').length;
    return `<button type="button" class="node s-${state}" data-to="${esc(name)}" title="Talk to ${esc(m.role)}">
      <span class="n-role">${esc(m.role)}</span><span class="n-name">${esc(name)} · ${esc(use)}${m.model || run?.model ? ` ${esc(m.model || run.model)}` : ''}<i>${esc(company(use))}</i></span>
      <span class="n-state"><span class="dot"></span>${esc(label)}</span>
      ${task ? `<span class="n-task">${task.after ? `<b>${esc(task.id)}</b> after ${esc(task.after)} · ` : `<b>${esc(task.id)}</b> · `}${esc(task.title)}</span>` : m.does ? `<span class="n-task">${esc(m.does)}</span>` : ''}
      <span class="n-foot">${done} done</span></button>`;
  }).join('');
  // ── The map tab: the team (from the war room's records) and the project's folders (with the team's recent work marked) ──
  const mapMembers = names.map((name) => { const m = team.find((x) => x.name === name) || { name, role: 'Helper chat' }; const [state, label, task] = memberState(name); const run = runs.filter((r) => r.name === name).pop(); return { name, role: m.role, company: company(m.use || run?.agent || 'claude'), state, label, task: task?.id }; });
  let projectMap;
  try { projectMap = projectMapSvg(scanProjectCached(path.dirname(store.root)), changedFiles(tasks)); } catch (e) { projectMap = `<p class="note">Could not draw the project map: ${esc(e.message)}</p>`; }
  const mapPane = `<section class="card"><div class="card-h"><h2>Who works with whom</h2><span class="meta">${mapMembers.length} chat${mapMembers.length === 1 ? '' : 's'}</span></div>
    <p class="why">Drawn from the war room's own records, so it is always current. Dashed lines are hand-offs: the next step starts when the one before is checked.</p>${teamMapSvg({ commander: cfg.commander, members: mapMembers, tasks, brain: cfg.commanderAgent || 'claude' })}</section>
    <section class="card"><div class="card-h"><h2>How the project is building</h2></div>
    <p class="why">The project's folders and which ones use each other. Green and yellow mark what the team reported, had checked or is working on. Nothing leaves this computer.</p>${projectMap}</section>`;
  // ── The step board: every chain of steps still running, each step with who has it and where it is now ──
  const progress = store.read('progress');
  const stepBox = (t) => {
    const [state, label] = stepState(t, tasks);
    const duty = dutyOf(store, t.agent);
    const m = team.find((x) => x.name === t.agent);
    const where = duty?.via || (m?.use === 'app' ? 'app' : m?.use || '');
    const p = progress[t.id];
    return `<div class="step s-${state}"><span class="st-id">${esc(t.id)}${t.review ? ' · review' : ''}</span><span class="st-title">${esc(t.title)}</span>
      <span class="st-who">${esc(t.agent)}${where ? ` · ${esc(where)}` : ''}</span><span class="n-state"><span class="dot"></span>${esc(label)}${t.rounds ? ` · round ${t.rounds}` : ''}</span>
      ${t.status === 'stuck' ? `<span class="st-now">Failed ${esc(t.fails)} times: ${esc(String(t.lastFail?.why || '').slice(0, 140))}</span>` : p && t.status !== 'verified' ? `<span class="st-now">“${esc(p.text)}” · ${esc(p.at.slice(11))}</span>` : t.status === 'rejected' && t.rejectNote ? `<span class="st-now">To change: ${esc(t.rejectNote.slice(0, 140))}</span>` : t.report && t.status !== 'verified' ? `<span class="st-now">${esc(t.report.summary.slice(0, 140))}</span>` : ''}</div>`;
  };
  const running2 = chains(tasks).slice(0, 6);
  const loose = tasks.filter((t) => ['claimed', 'rejected', 'reported', 'stuck'].includes(t.status) && !t.after && !tasks.some((x) => x.after === t.id)).slice(0, 6);
  const stepsCard = running2.length || loose.length ? `<section class="card steps-card"><div class="card-h"><h2>Steps now</h2><span class="meta">${running2.length} chain${running2.length === 1 ? '' : 's'} · updates by itself</span></div>
    <p class="why">Who has each step and where it is. A step gets the results of the one before it by itself; a review can send it back.</p>
    ${running2.map((c) => `<div class="chain">${c.map(stepBox).join('<span class="arrow">→</span>')}</div>`).join('')}
    ${loose.length ? `<div class="chain">${loose.map(stepBox).join('')}</div>` : ''}</section>` : '';
  // ── Skills: what the war room found for the work, waiting for the founder's yes to install ──
  // Only well-formed entries; the link and "known publisher" are worked out here, never taken from the file.
  const skillRows = store.read('skills').filter((s) => s.status !== 'declined' && SOURCE.test(s.source || '') && SKILL.test(s.skill || '')).slice(-6).reverse()
    .map((s) => ({ ...s, url: skillUrl(s), known: KNOWN.includes(s.source.split('/')[0].toLowerCase()), installs: Number(s.installs) || 0, stars: Number(s.stars) || null }));
  let installedCount = 0;
  try { installedCount = installedSkills(path.dirname(store.root)).length; } catch {}
  const skillsCard = skillRows.length ? `<section class="card"><div class="card-h"><h2>Skills found for your work</h2><span class="meta">${installedCount} installed · used by every agent</span></div>
    <p class="why">The war room gives each task the installed skills that fit it. When none fit, it looks in the public skills catalogue and only suggests ones from a known publisher or a well-starred project. A skill is instructions written by someone else: install only what you want every agent to follow.</p>
    ${skillRows.map((s) => `<div class="item"><div class="plain"><b>${esc(s.skill)}</b> · ${esc(s.source)}</div>
      <div class="meta">For: ${esc(String(s.need).slice(0, 120))} · ${esc(Number(s.installs).toLocaleString('en-GB'))} installs${s.stars ? ` · ${esc(s.stars)} GitHub stars` : ''}${s.known ? ' · known publisher' : ''} · <a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">read it</a></div>
      ${s.status === 'suggested' ? `<div class="btns"><button type="button" data-skill="${esc(s.id)}" data-skill-on="1">Install for all agents</button><button type="button" class="ghost" data-skill="${esc(s.id)}" data-skill-on="0">No</button></div><div class="out" id="skOut-${esc(s.id)}"></div>` : `<div class="meta">${esc({ installing: 'Installing… (if this stays for over 15 minutes, approve it again from the terminal)', installed: 'Installed ✓', failed: `Install failed${s.note ? `: ${s.note}` : ''}` }[s.status] || s.status)}</div>`}</div>`).join('')}</section>` : '';
  const cmdRun = runs.filter((r) => r.name === cfg.commander).pop();
  const cmdBusy = cmdRun && runStatus(cmdRun) === 'running';
  // Each real chat opens in the Claude app; chats are grouped the way the commander filed them (else by folder).
  const chatLabel = { working: 'Working now', needs: 'Needs you', review: 'Ready for you to check', idle: 'Idle', quiet: 'Quiet for days', ended: 'Closed' };
  const chatClass = { working: 's-working', needs: 's-check', review: 's-ready', idle: 's-duty' };
  const ago2 = (c) => ago(Date.now() - (c.lastMs || 0));
  const opener = (c, cls, title) => (appLink(c) ? `<a class="${cls}" href="${esc(appLink(c))}" title="${esc(title)}">` : `<div class="${cls}">`);
  const closer = (c) => (appLink(c) ? '</a>' : '</div>');
  const chatNode = (c) => `${opener(c, `node chat ${chatClass[c.now] || 's-wait'}`, `Open this chat in the Claude app${c.openedBy ? ` · opened by ${c.openedBy}` : ''}`)}
      <span class="n-role">${esc(c.title || c.name || `Chat ${c.id.slice(0, 8)}`)}</span><span class="n-name">${esc(c.folder)}${c.branch ? ` · ${esc(c.branch)}` : ''}${c.name ? `<i>${esc(c.name)}</i>` : ''}</span>
      <span class="n-state"><span class="dot"></span>${esc(chatLabel[c.now] || c.now)} · ${esc(ago2(c))}</span>${c.needs ? `<span class="n-need">${esc(c.needs.slice(0, 110))}</span>` : ''}${c.now === 'working' && c.doing ? `<span class="n-need">${esc(c.doing)}</span>` : ''}${closer(c)}`;
  // Chats the app says are blocked on the founder, with what each one needs.
  const needing = chats.filter((c) => c.now === 'needs' && stillAsked(c));
  // The same question asked by many runs of one job is one row with a count.
  const asks = groupAsks(needing);
  const needsList = asks.length ? `<div class="needs"><div class="panel-k">${asks.length} thing${asks.length > 1 ? 's' : ''} chats are waiting on you for</div>${asks.map((g) => `<div class="need-row"><b>${esc(g.title)}</b>${g.count > 1 ? ` <span class="grp">asked ${g.count} times</span>` : ''}<div class="meta">${esc(g.needs || '')}</div></div>`).join('')}</div>` : '';
  const others = chats.filter((c) => !c.commander);
  const groups = [];
  for (const c of others) { const k = c.group || String(c.folder).split(' · ')[0]; (groups.find((g) => g.k === k) || groups[groups.push({ k, list: [] }) - 1]).list.push(c); }
  const chatTiers = groups.map((g) => `<div class="chat-group"><div class="panel-k">${esc(g.k)} <span class="meta">${g.list.filter((c) => c.now === 'working').length}/${g.list.length} working</span></div><div class="tier team">${g.list.map(chatNode).join('')}</div></div>`).join('');
  const cmdC = chats.find((c) => c.commander);
  const cmdNode = cmdC
    ? `<div class="tier">${opener(cmdC, `node boss ${cmdC.now === 'working' ? 's-working' : 's-duty'}`, 'Open your commander chat')}<span class="n-role">Commander · ${esc(cmdC.title || cmdC.id.slice(0, 8))}</span><span class="n-name">your chat · plans, hands out work, checks it</span><span class="n-state"><span class="dot"></span>${cmdC.now === 'working' ? 'Working now' : `Waiting for you · ${esc(ago2(cmdC))}`}${questions.length ? ` · ${questions.length} question${questions.length > 1 ? 's' : ''} for you` : ''}</span>${closer(cmdC)}</div>`
    : null;
  const board = `<section class="card board-card"><div class="card-h"><h2>Your team</h2><span class="meta">${workingCount} working · ${names.length + chats.length} chat${names.length + chats.length === 1 ? '' : 's'}</span></div>
    <p class="why">You only talk to the commander. It picks who does each job, checks the work, and tells you when something needs your yes. Tap anyone to talk to them directly.</p>
    ${needsList}
    <div class="org">
      <div class="tier"><div class="node me"><span class="n-role">You</span><span class="n-name">the founder</span></div></div>
      ${cmdNode || `<div class="tier"><button type="button" class="node boss ${cmdBusy ? 's-working' : ''}" data-to="commander"><span class="n-role">Commander</span><span class="n-name">${esc(cfg.commander)} · plans, hands out work, checks it</span><span class="n-state"><span class="dot"></span>${cmdBusy ? 'Reading your message and routing it' : questions.length ? `Waiting on you (${questions.length} question${questions.length > 1 ? 's' : ''})` : reports.length ? `${reports.length} report${reports.length > 1 ? 's' : ''} to check` : 'Ready'}</span></button></div>`}
      ${nodes ? `<div class="tier team">${nodes}</div>` : ''}
      ${chatTiers}
      ${!nodes && !chats.length ? '<p class="note center">No chats in this project yet. Every chat you open in the Claude app in this project\'s folder, or a folder linked to it (war-room link FOLDER), shows here.</p>' : ''}
    </div>
    ${chats.length ? `<p class="note">These are your own chats in the Claude app. Blue waits for you, green is working.${chats.some((c) => appLink(c)) ? ' Tap one to open it.' : ''}</p>` : ''}
    ${!cmdC && chats.length ? '<p class="note">None of these is set as the commander yet, so the war room may start a background commander of its own. Tell your commander chat: "call name_chat with your id and commander: true", or run <code>war-room commander --chat "part of its title"</code>.</p>' : ''}
    ${nodes ? '<p class="note">Step-by-step work shows as <b>t2 after t1</b>: the next member starts by itself once the step before is checked.</p>' : ''}</section>`;

  // ── One box to talk: to the commander (default), answering one of its questions, or to one team member ──
  const qChips = questions.map((q) => {
    const m = q.text.match(/^(.*) \(suggested: (.*)\)$/s);
    return `<div class="ask" data-q="${esc(q.id)}" data-sug="${esc(m ? m[2] : '')}"><span class="ask-k">Commander asks</span><span class="ask-t">${esc(m ? m[1] : q.text)}</span>${m ? `<span class="ask-s">Suggested: ${esc(m[2])}</span>` : ''}<span class="ask-go">Answer →</span></div>`;
  }).join('');
  // The conversation: what you said and what the commander answered (the reply it left when it closed your message), and
  // what the secretary answered or did itself, which no commander has (the shared thread, talk.mjs).
  const theirs = store.read('messages').filter((m) => m.from === 'founder' && ['commander', cfg.commander].includes(m.to) && FOR_COMMANDER.test(m.text));
  const brain = cfg.commanderAgent || 'claude';
  const bub = (who, text, how = 'cmd') => `<div class="bub ${how}"><span class="bub-k">${who}</span>${esc(text)}</div>`;
  const me = (date, text) => bub(`You · ${esc(String(date).slice(5, 16).replace('T', ' '))}`, text, 'me');
  const handed = (e) => (e.links || [e]).some((l) => l.dir === path.dirname(store.root) && theirs.some((m) => m.id === l.msgId));
  const itsReply = (text) => text.startsWith('處理咗：「') || theirs.some((m) => m.reply && String(m.reply).slice(0, 1500) === text);
  const said = [
    ...theirs.map((m) => ({ ms: Date.parse(String(m.date).replace(' ', 'T')) || 0, html: me(m.date, wordsOf(m)) + (m.reply ? bub('Commander', m.reply) : bub('Commander', m.open ? (cmdBusy ? 'Reading it now…' : 'Has it. It will answer here.') : 'Done.', 'cmd wait')) })),
    ...readThread().filter((e) => e.project === projectName(store) && typeof e.text === 'string').flatMap((e) => {
      if (e.kind === 'say' && !handed(e)) return [{ ms: e.at, html: me(now(new Date(e.at)), e.text) + (e.thinking ? bub('War Room', 'Thinking…', 'cmd wait') : '') }];
      return e.kind === 'reply' && !itsReply(e.text) ? [{ ms: e.at, html: bub('War Room', e.text) }] : [];
    }),
  ].sort((a, b) => a.ms - b.ms).slice(-8);
  const thread = said.length ? `<div class="thread">${said.map((x) => x.html).join('')}</div>` : '';
  const first = secretaryReady() ? 'War Room reads it first: it answers what it knows here, keeps what is to be remembered, and hands work to the commander. ' : '';
  const talk = `<section class="card talk"><div class="card-h"><h2>Tell the commander</h2><span class="meta">${cmdC ? `work goes to ${esc(cmdC.title || 'your commander chat')}` : `thinks with ${esc(brain)}${cfg.commanderModel ? ` · ${esc(cfg.commanderModel)}` : ''}`}</span></div>
    ${qChips ? `<div class="asks">${qChips}</div>` : ''}
    ${thread}
    <div class="to-row"><span class="to-k">To</span><span id="toLabel" class="to-v">Commander</span><button type="button" class="link small" id="toReset" hidden>back to commander</button></div>
    <textarea id="say" placeholder="Anything in your own words: a goal, an idea, a change of mind, a worry."></textarea>
    <div class="row"><button class="send" type="button" id="sayBtn">Send</button><span class="note out" id="sayOut"></span></div>
    <p class="why">${first}${cmdC ? `${first ? 'Work' : 'It'} reaches your chat “${esc(cmdC.title || 'commander')}” by itself: when it finishes what it is doing, or at once if it is idle and open in the Claude app. If it is closed, the next time you open it.${appLink(cmdC) ? ` <a href="${esc(appLink(cmdC))}">Open it</a>` : ''}` : 'The commander starts working on it in the background right away — you do not need to open a chat.'}</p></section>`;

  const recent = log.slice(0, 5).map((e) => `<div class="item"><div class="plain">${esc(eventText(e))}</div><div class="meta">${esc(e.at)} · ${esc(e.agent || 'war room')}</div></div>`).join('');
  // ── Your tools: add-ons the commander built for this founder; each needs the founder's approval first ──
  const addons = addonList(store);
  const addonRow = (a) => {
    const w = a.waitingNow;
    const head = `<div class="ad-h"><b>${esc(a.title || a.name)}</b>${a.active && w && !w.error ? `<span class="pill ${w.items.length ? 'warn' : ''}">${w.items.length ? `${w.items.length} waiting` : 'nothing waiting'}</span>` : ''}</div>${a.purpose ? `<p class="note">${esc(a.purpose)}</p>` : ''}`;
    if (!a.active) {
      return `<li class="addon">${head}<p class="note">${a.off ? 'Switched off.' : 'Built by the commander. Read what it runs, then approve it:'}</p>
        ${['url', 'start', 'waiting'].filter((k) => a[k]).map((k) => `<p class="ad-cmd"><span class="meta">${{ url: 'Opens', start: 'Starts with', waiting: 'Checks with' }[k]}</span> <code>${esc(a[k])}</code></p>`).join('')}
        <button type="button" class="send" data-addon="${esc(a.name)}" data-on="1">${a.off ? 'Switch on' : 'Approve'}</button><span class="note out" id="adOut-${esc(a.name)}"></span></li>`;
    }
    return `<li class="addon">${head}
      ${w?.error ? `<p class="note late">Its check failed: ${esc(w.error)}</p>` : ''}
      ${w?.items.length ? `<ul class="ad-wait">${w.items.slice(0, 3).map((l) => `<li>${esc(l.slice(0, 140))}</li>`).join('')}${w.items.length > 3 ? `<li class="meta">and ${w.items.length - 3} more</li>` : ''}</ul>` : ''}
      <div class="ad-act">${a.url ? `<a class="send" href="${esc(a.url)}" target="_blank" rel="noopener">Open</a>` : ''}<button type="button" class="link" data-addon="${esc(a.name)}" data-on="0">Switch off</button><span class="note out" id="adOut-${esc(a.name)}"></span></div></li>`;
  };
  const toolsCard = addons.length ? `<section class="card"><div class="card-h"><h2>Your tools</h2><span class="meta">${addons.length}</span></div><ul class="addons">${addons.map(addonRow).join('')}</ul>${addons.some((a) => a.url) ? '<p class="note">Open works on this computer; the phone link cannot reach these pages.</p>' : ''}</section>` : '';
  const recentCard = `<section class="card"><div class="card-h"><h2>Recent</h2><span class="meta">last 5</span></div>${recent || '<p class="note">Nothing yet.</p>'}<button class="link" type="button" data-go="details">See everything in Details →</button></section>`;

  const short = (text, n) => (String(text).length > n ? `${String(text).slice(0, n - 1)}…` : String(text));
  const approvalRow = (x) => {
    const e = explainApproval(x);
    const rule = x.type === 'rule';
    // One line to decide from; everything longer waits behind "Details".
    const line = rule ? x.why || '' : e.says ? `${e.fromGuard ? 'The chat describes it as' : 'The chat\'s reason'}: ${short(e.says, 110)}` : 'The chat gave no reason.';
    const risks = e.risks.map((r) => `<li>${r.title === e.title ? '' : `<b>${esc(r.title)}.</b> `}${esc(r.meaning)}${r.line ? `<span class="ap-line"><span>Asked because of</span><code>${esc(r.line)}</code></span>` : ''}</li>`).join('');
    const more = `${!rule && e.title.length > 90 ? `<p class="ap-says">${esc(e.title)}</p>` : ''}${!rule && e.says.length > 110 ? `<p class="ap-says">${esc(e.says)}</p>` : ''}${risks ? `<ul class="ap-risks">${risks}</ul>` : ''}${x.command ? `<div class="cmd"><span>Will run exactly:</span><code>${esc(x.command)}</code></div>` : ''}<div class="meta">${esc(x.id)} · asked by ${esc(x.agent)} · ${esc(x.asked)}</div>`;
    return `<div class="ap" data-ap="${esc(x.id)}">
      <div class="ap-main"><div class="qt"${x.way ? ' style="white-space:pre-wrap"' : ''}>${esc(rule ? e.title : short(e.title, 90))}</div><p class="ap-says note">${esc(line)}</p>
      <details class="ap-more"><summary>Details</summary>${more}</details></div>
      <div class="ap-btns"><button class="send" type="button" data-approve="${esc(x.id)}" data-yes="1">Approve</button><button class="ghost" type="button" data-approve="${esc(x.id)}" data-yes="0">Deny</button></div>
      <span class="note out"></span></div>`;
  };
  const approvalCards = [
    capped(approvals.slice().reverse().map(approvalRow), 3),
    ...judged.map((g) => `<div class="ap">
      <div class="ap-main"><div class="qt">Goal: ${esc(g.title)}</div>
      <div class="note" style="margin:2px 0 0">Commander recommends <b>${esc(g.verdict?.recommendation)}</b> — ${esc(g.verdict?.reason || '')}${g.verdict?.strongerVersion && g.verdict.strongerVersion !== 'none' ? `. Improved version: ${esc(g.verdict.strongerVersion)}` : ''}</div></div>
      <div class="ap-btns">${['keep', 'improve', 'later', 'drop'].map((c) => `<button class="${c === g.verdict?.recommendation ? 'send' : 'ghost'}" type="button" data-goal="${esc(g.id)}" data-mark="${goalMark(g)}" data-choice="${c}">${c === 'improve' ? 'Improved' : c[0].toUpperCase() + c.slice(1)}</button>`).join('')}</div>
      <span class="note out"></span></div>`),
  ].join('');
  const approveCard = toApprove ? `<section class="card approve"><div class="card-h"><h2>Approve</h2><span class="pill warn">${toApprove}</span></div>${approvalCards}
    <p class="note">These come from team members working in the background; a chat you are in asks you right there. One approval covers that one action, once, for 30 minutes. A request clears itself, and nothing runs, after a day, or once its chat has worked on for an hour without it (a push, a deploy and the like wait the full day).</p></section>` : '';

  // Debates: every agent's final answer side by side, with the company behind it.
  const debateCard = (d, full) => {
    const last = d.results?.[d.results.length - 1] || [];
    const finals = d.finals || last.map((a) => ({ seat: a.seat, final: a.ok ? (a.final || '…') : a.text }));
    const seats = finals.length ? finals : d.seats.map((s) => ({ seat: s.seat, final: d.status === 'done' ? '' : 'thinking…' }));
    const rounds = full ? (d.results || []).map((round, i) => `<details class="ms"><summary><span class="tag">R${i + 1}</span>${i ? 'After reading the others' : 'Blind answers'}</summary>${round.map((a) => `<div class="item"><div class="meta">${esc(a.seat)} · ${esc(company(String(a.seat).split(':')[0]))}${a.ok ? '' : ' · failed'}</div><div class="plain pre">${esc(a.text)}</div></div>`).join('')}</details>`).join('') : '';
    return `<section class="card debate"><div class="card-h"><h2>Debate ${esc(d.id)} · ${esc(d.status)}</h2><span class="meta">${esc(d.created)}</span></div>
      <div class="goal">${esc(d.question)}</div>
      ${d.companies?.length < 2 ? '<p class="note">All seats are from one company, so agreement here is weak evidence.</p>' : ''}
      <div class="seats">${seats.map((f) => `<div class="hud-card ${d.status === 'running' ? 'working' : ''}"><div class="hud-who"><span class="dot"></span>${esc(f.seat)}<small>${esc(company(String(f.seat).split(':')[0]))}</small></div><div class="hud-last">${esc(f.final)}</div></div>`).join('')}</div>${rounds}</section>`;
  };
  const latestDebate = debates[debates.length - 1];
  const mainDebate = latestDebate && (latestDebate.status !== 'done' || String(latestDebate.finished || latestDebate.created).startsWith(today)) ? debateCard(latestDebate, false) : '';

  // Standing yeses in force: what chats may do without asking, how much of today's limit is used, and how to stop it.
  const standing = standingList(store);
  const standingCard = standing.length ? `<section class="card"><div class="card-h"><h2>Standing yes</h2><span class="pill">${standing.length}</span></div>${standing.map((x) => `<p class="note"><b>${esc(x.title)}</b> · ${x.usedToday}/${x.perDay} today. ${esc(x.meaning)} Off: <code>war-room allow ${esc(x.kind)} --off</code></p>`).join('')}</section>` : '';
  const mainPane = `${approveCard}${standingCard}
    <div class="grid g-main"><div class="col">${talk}${stepsCard}${board}</div><div class="col">${goalPanel}${todayPanel}${skillsCard}${toolsCard}${recentCard}</div></div>
    ${mainDebate}`;

  // ── DETAILS TAB ─────────────────────────────────────
  const goalCards = goals.map((g) => `<section class="card"><h2>${g === main ? 'Main goal' : 'Goal'} · ${esc(g.status)}</h2>
    <div class="goal">${esc(g.title)}</div>
    ${g.verdict ? `<p class="note">Judged: ${esc(g.verdict.recommendation)} — ${esc(g.verdict.reason)}</p>` : ''}
    ${g.improved ? `<p class="note">Chosen improved version: ${esc(g.improved)}</p>` : ''}
    ${(g.milestones || []).map((m, i) => `<details class="ms"><summary><span class="tag">L${i + 1}</span>${esc(m.title)} <span class="meta">${m.checks.filter((c) => c.verified).length}/${m.checks.length}</span></summary>
      <p class="note">Win: ${esc(m.win)}</p><ul class="checks">${m.checks.map((c) => `<li class="${c.verified ? 'ok' : ''}">${c.verified ? '✓' : '○'} ${esc(c.text)}${c.evidence ? ` <span class="meta">— ${esc(c.evidence)}</span>` : ''}</li>`).join('')}</ul></details>`).join('')}
  </section>`).join('');

  const taskRows = tasks.slice().reverse().map((t) => `<div class="item"><div class="plain"><span class="tag">${esc(t.status)}</span>${esc(t.title)}</div><div class="meta">${esc(t.id)} · ${esc(t.agent)} · done when: ${esc(t.doneCheck)}</div></div>`);
  // Memory map: every kind as a region with its count; problems also grouped by the chat that hit them.
  const kinds = [['reference', 'What features follow', 'ok'], ['problem', 'Problems hit', 'bad'], ['idea', 'New ideas', 'accent'], ['todo', 'To do', 'warn'], ['decision', 'Decisions', 'warn'], ['rule', 'Rules', 'bad'], ['never', 'Never again', 'bad'], ['pref', 'Preferences', 'accent'], ['fact', 'Facts', 'ok']];
  const active = memory.filter((m) => m.status === 'active' && m.kind !== 'question');
  const row = (m) => `<div class="item"><div class="plain">${esc(m.text)}</div><div class="meta">${esc(m.id)} · ${esc(m.date)} · ${esc(m.source || '')}</div></div>`;
  const regions = kinds.map(([k, label, tone]) => `<a class="region t-${tone}" href="#mem-${k}"><b>${active.filter((m) => m.kind === k).length}</b><span>${label}</span></a>`).join('');
  const problems = active.filter((m) => m.kind === 'problem');
  const bySource = Object.create(null);
  for (const p of problems) (bySource[p.source || 'unknown'] ||= []).push(p);
  const problemMap = Object.entries(bySource).map(([src, ps]) => `<div class="hud-card"><div class="hud-who"><span class="dot bad"></span>${esc(src)}<small>${ps.length}</small></div><div class="hud-last">${esc(ps[ps.length - 1].text.slice(0, 110))}</div></div>`).join('');
  const memCards = kinds.map(([k, label]) => {
    const rows = active.filter((m) => m.kind === k).reverse().map(row);
    return rows.length ? `<details class="mem" id="mem-${k}"${k === 'problem' || k === 'idea' ? ' open' : ''}><summary>${label} <span class="meta">${rows.length}</span></summary>${capped(rows)}</details>` : '';
  }).join('');
  const memoryMap = `<section class="card"><h2>Memory map · ${active.length} kept, stored automatically</h2>
    <div class="regions">${regions}</div>
    ${problemMap ? `<h2 style="margin-top:16px">Problems by chat</h2><div class="party">${problemMap}</div>` : ''}
    <div style="margin-top:14px">${memCards || '<p class="note">Empty.</p>'}</div>
    <details class="mem" id="mem-starter"><summary>Starter rules (built in) <span class="meta">${starterRules().length}</span></summary>${starterRules().map((r) => `<div class="item"><div class="plain">${esc(r.text)}</div><div class="meta">${esc(r.id)} · built in</div></div>`).join('')}<p class="note">Add your own rule: tell the commander "new rule: …" in chat, then tap Approve here. Switch a built-in one off: <code>war-room rules --off s3 --yes</code></p></details></section>`;
  const msgRows = messages.filter((m) => m.open).reverse().map((m) => `<div class="item"><div class="plain"><span class="tag">${esc(m.kind)}</span>${esc(m.from === 'founder' ? wordsOf(m) : m.text)}</div><div class="meta">#${m.id} · ${esc(m.from)} → ${esc(m.to)} · ${esc(m.date)}</div></div>`);
  const logRows = log.map((e) => `<div class="item"><div class="plain">${esc(eventText(e))}</div><div class="meta">${esc(e.at)} · ${esc(e.agent || 'war room')}</div></div>`);

  const details = `
    <nav class="jump"><a href="#d-memory">Memory map</a><a href="#d-goals">Goals</a><a href="#d-tasks">Tasks</a><a href="#d-debates">Debates</a><a href="#d-msgs">Messages</a><a href="#d-log">Log</a></nav>
    <div id="d-memory">${memoryMap}</div>
    <div id="d-debates">${debates.slice().reverse().slice(0, 10).map((d) => debateCard(d, true)).join('') || '<section class="card"><h2>Debates</h2><p class="note">None yet. Ask the commander to put a question to several agents.</p></section>'}</div>
    <div class="grid g-2"><div class="col" id="d-goals">${goalCards || '<section class="card"><h2>Goals</h2><p class="note">None yet.</p></section>'}</div>
      <div class="col" id="d-tasks"><section class="card"><div class="card-h"><h2>Tasks</h2><span class="meta">${taskRows.length}</span></div>${capped(taskRows) || '<p class="note">None yet.</p>'}</section></div></div>
    <div class="grid g-2"><div class="col" id="d-msgs"><section class="card"><div class="card-h"><h2>Open messages</h2><span class="meta">${msgRows.length}</span></div>${capped(msgRows) || '<p class="note">None.</p>'}</section></div>
      <div class="col" id="d-log"><section class="card"><div class="card-h"><h2>Full log</h2><span class="meta">${logRows.length}</span></div>${capped(logRows) || '<p class="note">Nothing yet.</p>'}</section></div></div>`;

  // ── SHELF TAB ───────────────────────────────────────
  // Documents to reread. Each is read from the project file now, never from a stored copy.
  const shelf = store.read('shelf');
  const sections = [];
  for (const b of shelf) {
    const sec = sections.find((x) => x.name === b.category) || sections[sections.push({ name: b.category, books: [] }) - 1];
    sec.books.push(b);
  }
  const books = shelf.map((b) => {
    const r = readShelfItem(store, b);
    return `<article class="book card" id="book-${esc(b.id)}" hidden>
      <div class="book-bar"><button type="button" class="link small" data-close-book>← Back to the shelf</button><span class="meta">${esc(b.category)} · ${esc(b.path)}</span></div>
      ${r.error ? `<p class="note out bad">Cannot show this file: ${esc(r.error)}</p>` : `<div class="md">${markdownToHtml(r.text)}</div>`}
      <div class="book-bar foot"><button type="button" class="link small" data-close-book>← Back to the shelf</button><button type="button" class="send${b.readAt ? ' done' : ''}" data-read="${esc(b.id)}" data-was="${b.readAt ? 1 : 0}">${b.readAt ? '✓ Read · tap to undo' : 'I\'ve read this'}</button><span class="meta">on the shelf since ${esc(b.added)}${b.readAt ? ` · read ${esc(b.readAt)}` : ''}</span></div><span class="note out" id="readOut-${esc(b.id)}"></span></article>`;
  }).join('');
  const shelfList = sections.map((sec) => `<section class="card"><div class="card-h"><h2>${esc(sec.name)}</h2><span class="meta">${sec.books.length}</span></div>
    ${sec.books.map((b) => `<button type="button" class="spine" data-book="${esc(b.id)}"><span class="spine-t">${esc(b.title)}</span><span class="meta">${esc(b.path)} · ${esc(String(b.added).slice(0, 10))}</span></button>`).join('')}</section>`).join('');
  const learnCards = goals.filter((g) => g.verdict?.learn?.length && !['done', 'later'].includes(g.status)).map((g) => {
    const notes = shelf.filter((b) => b.goalId === g.id);
    return `<section class="card"><div class="card-h"><h2>To learn for: ${esc(g.title)}</h2><span class="meta">${g.verdict.learn.filter((t) => notes.some((b) => b.topic === t)).length}/${g.verdict.learn.length} written</span></div>
    ${studyBar(studyProgress(g, shelf))}
    ${g.verdict.learn.map((t) => { const b = notes.find((x) => x.topic === t); return b ? `<button type="button" class="spine" data-book="${esc(b.id)}"><span class="spine-t">${esc(t)}</span><span class="meta">${b.readAt ? '✓ Read' : 'Not read yet · tap to read'}</span></button>` : `<div class="spine"><span class="spine-t">${esc(t)}</span><span class="meta">Note not written yet</span></div>`; }).join('')}</section>`;
  }).join('');
  const showShelf = shelf.length > 0 || learnCards !== '';
  const shelfPane = `<div id="shelfList" class="shelf">${learnCards}${shelfList || learnCards || '<section class="card"><h2>Shelf</h2><p class="note">Nothing on the shelf yet. Ask the commander to shelve a note, e.g. "put docs/notes/01.md on the shelf".</p></section>'}
    <p class="note">The shelf shows each file as it is in the project right now; nothing is copied. The commander adds or removes files with the <code>shelve</code> tool.</p></div>${books}`;

  const pills = [
    questions.length + toApprove ? `<span class="pill warn">${questions.length + toApprove} waiting on you</span>` : '<span class="pill ok">Nothing waits on you</span>',
    `<span class="pill ${workingCount ? 'ok' : ''}">${workingCount} chat${workingCount === 1 ? '' : 's'} working</span>`,
    needing.length ? `<span class="pill warn">${needing.length} chat${needing.length > 1 ? 's' : ''} need${needing.length > 1 ? '' : 's'} you</span>` : '',
    reports.length ? `<span class="pill">${reports.length} to check</span>` : '',
  ].join('');

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>War room · ${esc(cfg.project)}</title>
<style>
:root{--bg:#0e0d12;--surface:#17151d;--surface2:#201d29;--ink:#eeeaf6;--muted:#a09bb0;--line:#2d2938;--accent:#a184f2;--accent-ink:#130c26;--ok:#5ac38a;--warn:#e2a64f;--bad:#f2766c;--font:"Geist",system-ui,-apple-system,sans-serif;--mono:"Geist Mono",ui-monospace,Menlo,monospace;color-scheme:dark}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 var(--font);padding:18px 16px 48px}
.wrap{max-width:1120px;margin:0 auto;display:grid;gap:22px}
.top{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;padding-bottom:18px;border-bottom:1px solid var(--line)}
.eyebrow{font-family:var(--mono);font-size:11px;letter-spacing:.2em;color:var(--accent);margin-bottom:4px}
.grid{display:grid;gap:18px;align-items:start}.col{display:grid;gap:18px;min-width:0}
.g-main{grid-template-columns:1.35fr 1fr}.g-desk{grid-template-columns:1.2fr 1fr}.g-2{grid-template-columns:1fr 1fr}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
.kpi{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:14px 16px;display:grid;gap:2px}
.kpi-k{font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);font-weight:600}
.kpi b{font-family:var(--mono);font-size:28px;font-weight:500;letter-spacing:-.02em;line-height:1.2}.kpi-s{font-size:12.5px;color:var(--muted)}
.kpi.t-accent b{color:var(--accent)}.kpi.t-ok b{color:var(--ok)}.kpi.t-warn{border-color:#e2a64f66}.kpi.t-warn b{color:var(--warn)}
.card-h{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:10px}.card-h h2{margin:0}
.panel-k{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#a99be0;font-weight:600;margin-bottom:10px}
.goal-panel{padding:18px 20px}.boss-name{font-size:16px;letter-spacing:.02em}
.approve{border-color:#e2a64f88;box-shadow:0 0 0 1px #e2a64f22 inset,0 8px 30px #e2a64f14}
.ap{display:grid;grid-template-columns:1fr auto;gap:10px 16px;align-items:center;padding:12px 0;border-top:1px solid var(--line)}.ap:first-of-type{border-top:0;padding-top:0}
.ap-btns{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}.ap .out{grid-column:1/-1}
.ap-main{min-width:0}.ap-says{margin:4px 0}.ap-more summary{cursor:pointer;font-size:12px;color:var(--muted)}.ap-more summary::before{content:"▸ "}.ap-more[open] summary::before{content:"▾ "}.ap-risks{margin:6px 0;padding-left:18px;display:grid;gap:6px}.ap-line{display:grid;gap:2px;margin-top:3px}.ap-line span,.cmd span{font-size:12px;color:var(--warn);font-weight:600}.ap-line code{display:block;white-space:pre-wrap;word-break:break-all;font-size:12.5px}.cmd{margin:8px 0 4px;display:grid;gap:4px}.cmd code{max-height:260px;overflow:auto;display:block;white-space:pre-wrap;word-break:break-all;font-size:12.5px;padding:8px 10px;border:1px solid #e2a64f55}
.btns{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.ghost{border:1px solid var(--line);background:var(--surface2);color:var(--ink);border-radius:10px;padding:9px 14px;font-weight:500}
@media (max-width:560px){.ap{grid-template-columns:1fr}.ap-btns{justify-content:stretch}.ap-btns button{flex:1;padding:12px}}
.divider{height:1px;background:var(--line);margin:16px 0}
.jump{display:flex;gap:6px;flex-wrap:wrap}.jump a{font-size:13px;color:var(--muted);text-decoration:none;padding:5px 12px;border-radius:999px;background:var(--surface);border:1px solid var(--line)}.jump a:hover{color:var(--ink)}
@media (max-width:860px){.g-main,.g-desk,.g-2{grid-template-columns:1fr}.kpis{grid-template-columns:repeat(2,1fr)}.top{align-items:flex-start}}
h1{font-size:22px;letter-spacing:-.01em;margin:0}
h2{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:0 0 10px;font-weight:600}
.sub,.meta{font-family:var(--mono);font-size:12px;color:var(--muted)}.sub{font-size:13px;margin-top:2px}
.pills{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.pill{font-size:12.5px;padding:3px 10px;border-radius:999px;background:var(--surface2);color:var(--muted);font-weight:500}.pill.ok{color:var(--ok)}.pill.warn{color:var(--warn)}
.tabs{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:4px;padding:4px;background:var(--surface);border:1px solid var(--line);border-radius:12px;min-width:240px}
@media (max-width:860px){.tabs{width:100%;position:sticky;top:8px;z-index:3}}
.tabs button{border:0;background:none;color:var(--muted);padding:9px;border-radius:9px;font-weight:600}
.tabs button.on{background:var(--accent);color:var(--accent-ink)}.mapsvg{width:100%;height:auto;display:block;margin:6px 0}.mapsvg .nt{font:600 13px system-ui,sans-serif;fill:#fff}.mapsvg .ns{font:11px system-ui,sans-serif;fill:#a0a0ad}.mapsvg .el{font:10.5px system-ui,sans-serif;fill:#a0a0ad}.lgs{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12px;color:var(--muted);margin-top:4px}.lg i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px}.lg i.dash{border-radius:0;height:0;border-top:2px dashed #a78bfa;width:16px;background:none}
.tab-n{font-family:var(--mono);font-size:11px;opacity:.75}
.shelf{display:grid;gap:18px}
.spine{font:inherit;color:var(--ink);text-align:left;display:grid;gap:2px;width:100%;border:0;border-top:1px solid var(--line);background:none;padding:11px 0}.spine:first-of-type{border-top:0;padding-top:2px}.spine:hover .spine-t{color:var(--accent)}.spine-t{font-weight:600;font-size:15.5px;overflow-wrap:anywhere}
.book{max-width:820px;width:100%;margin:0 auto;padding:22px clamp(16px,4vw,40px) 26px}
.book-bar{display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap}.book-bar .link{padding:0}.book-bar.foot{margin-top:28px;padding-top:14px;border-top:1px solid var(--line)}
.md{font-family:var(--font),"PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif;font-size:16.5px;line-height:1.85;overflow-wrap:anywhere;margin-top:14px}
.md h1,.md h2,.md h3,.md h4,.md h5,.md h6{color:var(--ink);text-transform:none;letter-spacing:0;line-height:1.4;margin:1.6em 0 .5em;font-weight:700}
.md h1{font-size:26px;margin-top:.4em}.md h2{font-size:21px;padding-bottom:6px;border-bottom:1px solid var(--line)}.md h3{font-size:17.5px;color:#cfc4f7}.md h4{font-size:16px}.md h5,.md h6{font-size:15px;color:var(--muted)}
.md p{margin:.7em 0}.md ul,.md ol{margin:.6em 0;padding-left:1.6em}.md li{margin:.25em 0}.md li>ul,.md li>ol{margin:.2em 0}
.md strong{color:#fff;font-weight:700}.md em{font-style:italic}.md del{color:var(--muted)}.md a{color:var(--accent)}.md .md-link{color:var(--accent);border-bottom:1px dotted}
.md code{font-size:.86em;padding:1px 6px}.md pre{background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:14px 16px;overflow-x:auto;line-height:1.6}.md pre code{background:none;padding:0;font-size:13.5px;white-space:pre}
.md blockquote{margin:.8em 0;padding:4px 16px;border-left:3px solid var(--accent);color:var(--muted)}
.md hr{border:0;border-top:1px solid var(--line);margin:1.8em 0}
.md-table{overflow-x:auto;margin:.9em 0}.md table{border-collapse:collapse;min-width:100%;font-size:15px;line-height:1.6}.md th,.md td{border:1px solid var(--line);padding:8px 12px;text-align:left;vertical-align:top}.md th{background:var(--surface2);font-weight:700}
button.tick{padding:0;background:none;cursor:pointer}button.tick:hover{background:#a184f233}li.ok button.tick{background:var(--ok)}
.how{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.how li{display:flex;gap:10px;align-items:flex-start;font-size:13.5px;color:var(--muted);background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:10px 12px}.how b{flex:none;width:22px;height:22px;border-radius:50%;background:var(--surface2);color:var(--accent);display:grid;place-items:center;font-family:var(--mono);font-size:12px}
@media (max-width:860px){.how{grid-template-columns:1fr;gap:6px}.how li{padding:7px 10px;font-size:12.5px}}
.why{color:var(--muted);font-size:13px;margin:0 0 12px}.talk .why{margin:10px 0 0}
.asks{display:grid;gap:8px;margin-bottom:12px}
.ask{display:grid;gap:2px;text-align:left;border:1px solid #e2a64f55;background:#e2a64f0d;border-radius:10px;padding:9px 12px;cursor:pointer}.ask.on{border-color:var(--warn);box-shadow:0 0 0 1px var(--warn) inset}
.ask-k{font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--warn);font-weight:600}.ask-t{font-weight:600}.ask-s{font-size:12.5px;color:var(--muted)}.thread{display:flex;flex-direction:column;gap:6px;margin:8px 0}.bub{max-width:92%;padding:8px 11px;border-radius:12px;font-size:14px;line-height:1.4}.bub-k{display:block;font-size:11px;opacity:.6;margin-bottom:2px}.bub.me{align-self:flex-end;background:var(--accent-soft,#2a2a38)}.bub.cmd{align-self:flex-start;background:var(--card2,#1e1e27)}.bub.wait{opacity:.7}
.ask-go{font-size:12.5px;color:var(--accent)}
.to-row{display:flex;gap:8px;align-items:baseline;margin-bottom:6px;font-size:13px}.to-k{color:var(--muted)}.to-v{font-weight:600;color:var(--accent)}.link.small{padding:0;font-size:12.5px}
.talk textarea{min-height:84px}
.org{display:grid;gap:22px;position:relative}
.tier{display:flex;justify-content:center;flex-wrap:wrap;gap:10px;position:relative}
.tier+.tier::before{content:"";position:absolute;top:-22px;left:50%;height:22px;border-left:1px dashed #3a2f66}
.tier.team{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));border-top:1px dashed #3a2f66;padding-top:14px}
.node{font:inherit;color:var(--ink);text-align:left;display:grid;gap:3px;min-width:0;border:1px solid #3a2f66;background:#17142a;border-radius:10px;padding:10px 12px;cursor:pointer}
.node:hover{border-color:var(--accent)}.node.me{cursor:default;background:var(--surface2);border-color:var(--line);text-align:center;min-width:160px}
.node.boss{min-width:260px;max-width:420px;border-color:var(--accent);background:linear-gradient(160deg,#211a3d,#17142a)}
.n-role{font-weight:600}.n-name{font-family:var(--mono);font-size:11.5px;color:var(--muted);overflow-wrap:anywhere}.n-name i{font-style:normal;margin-left:6px;color:#a99be0}
.n-state{display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--muted)}.n-task{font-size:12.5px;color:var(--ink);overflow-wrap:anywhere}.n-task b{font-family:var(--mono);font-weight:500;color:var(--accent)}.n-foot{font-size:11px;color:var(--muted);font-family:var(--mono)}
.s-working{border-color:var(--ok)}.s-working .dot{background:var(--ok);box-shadow:0 0 8px var(--ok);animation:pulse 1.4s infinite}.s-working .n-state{color:var(--ok)}
.s-check .dot,.s-ready .dot{background:var(--warn)}.s-check .n-state{color:var(--warn)}.s-stopped{border-color:#f2766c88}.s-stopped .dot{background:var(--bad)}.s-stopped .n-state{color:var(--bad)}
.chat-group{display:grid;gap:8px}.chat-group .tier.team{border-top:0;padding-top:0}a.node{text-decoration:none}.past-due{margin:6px 0 8px}
.s-wait .dot{background:#6b6580}.s-done .dot{background:var(--ok)}.center{text-align:center}
.s-duty{border-color:#5aa7ff88}.s-duty .dot{background:#5aa7ff}.s-duty .n-state{color:#8cc2ff}.s-back{border-color:#f2766c88}.s-back .dot{background:var(--bad)}.s-back .n-state{color:var(--bad)}
.chain{display:flex;flex-wrap:wrap;align-items:stretch;gap:6px;margin-top:10px}.arrow{align-self:center;color:var(--muted)}
.step{display:grid;gap:3px;min-width:150px;flex:1 1 150px;border:1px solid #3a2f66;background:#17142a;border-radius:10px;padding:9px 11px}
.st-id{font-family:var(--mono);font-size:11px;color:var(--accent)}.st-title{font-size:13.5px}.st-who{font-size:12px;color:var(--muted)}.st-now{font-size:12px;color:var(--ink);opacity:.85;overflow-wrap:anywhere}
.pane{display:none;gap:18px}.pane.on{display:grid}
.card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px 18px;min-width:0}
.q{display:grid;gap:8px}.q+.q{margin-top:12px;padding-top:12px;border-top:1px solid var(--line)}
.qt{font-weight:600;overflow-wrap:anywhere}
.quick{display:flex;flex-wrap:wrap;gap:6px}
button{font:inherit;cursor:pointer}
.quick button{border:1px solid var(--line);background:var(--surface2);color:var(--ink);border-radius:999px;padding:6px 13px;font-weight:500}
textarea{width:100%;font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:9px 10px;resize:vertical;min-height:60px}
button:focus-visible,textarea:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.send.armed{background:var(--warn)}.send{border:0;background:var(--accent);color:var(--accent-ink);border-radius:10px;padding:9px 18px;font-weight:600}.send:disabled{opacity:.5}
.link{border:0;background:none;color:var(--accent);padding:10px 0 0;font-weight:500}
.note{color:var(--muted);font-size:13px;margin:8px 0 0}.out{margin:0}.out.ok{color:var(--ok)}.out.bad{color:var(--bad)}
.empty{color:var(--ok);font-weight:600;margin:0}
.goal{font-size:15px;font-weight:600;overflow-wrap:anywhere}
.item{display:grid;gap:2px;padding:9px 0;border-top:1px solid var(--line)}.item:first-of-type{border-top:0;padding-top:0}
.plain{overflow-wrap:anywhere}
.tag{display:inline-block;font-family:var(--mono);font-size:11.5px;padding:1px 7px;border-radius:6px;background:var(--surface2);color:var(--accent);margin-right:6px}
code{font-family:var(--mono);font-size:12px;background:var(--surface2);padding:1px 6px;border-radius:6px}
details summary{cursor:pointer;list-style:none}details summary::-webkit-details-marker{display:none}
details.more summary{color:var(--accent);padding:10px 0 2px;font-size:13.5px}
details.mem{border-top:1px solid var(--line);padding:10px 0}details.mem:first-of-type{border-top:0;padding-top:0}details.mem summary{font-weight:600}details.mem[open] summary{margin-bottom:8px}
details.ms{padding:8px 0;border-top:1px solid var(--line)}details.ms summary{font-size:14px}
ul.checks{list-style:none;margin:6px 0 0;padding:0;font-size:13.5px;color:var(--muted)}ul.checks li{padding:2px 0}ul.checks li.ok{color:var(--ok)}
/* Game HUD: boss bar, level bars, chat cards. */
.hud{background:linear-gradient(160deg,#17122b,#0e0d16 70%);border:1px solid #3a2f66;border-radius:14px;padding:14px 15px;font-family:var(--mono);box-shadow:0 0 22px rgba(125,88,230,.18);min-width:0}
.hud h3{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#a99be0;margin:16px 0 8px;font-weight:600}
.boss-top{display:flex;justify-content:space-between;gap:8px;font-size:13px;letter-spacing:.06em;font-weight:600}.boss-cd{color:#ffb454;white-space:nowrap}
.hp{height:18px;border:2px solid #5a1f2a;background:#240a10;border-radius:4px;overflow:hidden;margin:8px 0 6px}.hp span{display:block;height:100%;background:repeating-linear-gradient(90deg,#e0384f 0 10px,#b82a3e 10px 12px);transition:width .6s}
.boss-sub{font-size:12px;color:var(--muted)}
ul.daily{list-style:none;margin:0;padding:0;font-family:var(--font);font-size:14px}
ul.daily li{display:flex;gap:10px;align-items:flex-start;padding:6px 0}ul.daily li.ok{color:var(--muted);text-decoration:line-through}ul.daily li.none{color:var(--muted);font-size:13px}
.box{width:18px;height:18px;flex:none;margin-top:2px;border:2px solid var(--accent);border-radius:5px;display:grid;place-items:center;font-size:11px;color:var(--accent-ink);text-decoration:none}li.ok .box{background:var(--ok);border-color:var(--ok)}
.lv{display:grid;grid-template-columns:26px 1fr 40px;gap:8px;align-items:center;margin:6px 0;font-size:12px}.lv-id{color:#a99be0;font-weight:600}.lv-n{text-align:right;color:var(--muted);font-size:11px}
.xp{position:relative;height:20px;border:1px solid #3a2f66;background:#17142a;border-radius:3px;overflow:hidden}.xp span{position:absolute;inset:0 auto 0 0;background:linear-gradient(90deg,#6d4fd1,#a184f2)}
.xp em{position:relative;display:block;padding:0 8px;line-height:18px;font-style:normal;font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#eeeaf6}
.send.done{background:var(--ok)}.study .xp span{background:linear-gradient(90deg,#2f7fd1,#6fb6f2)}
.addons{list-style:none;margin:0;padding:0}.addon{padding:12px 0;border-top:1px solid var(--line,#2a2a38)}.addon:first-child{border-top:0;padding-top:4px}.ad-h{display:flex;justify-content:space-between;gap:8px;align-items:center}.ad-h b{font-size:14px}.pill{font-size:11px;padding:2px 8px;border-radius:99px;background:#24242e;color:var(--muted);white-space:nowrap}.pill.warn{background:#3a2a10;color:#ffc46b}.ad-cmd{margin:4px 0;font-size:12px;overflow-wrap:anywhere}.ad-cmd code{font-size:11.5px}.ad-wait{margin:6px 0;padding-left:18px;font-size:12.5px;color:var(--muted)}.ad-wait li{margin:2px 0;overflow-wrap:anywhere}.ad-act{display:flex;gap:10px;align-items:center;margin-top:8px;flex-wrap:wrap}a.send{text-decoration:none;display:inline-block}.note.late{color:#ff8a8a}
.lv-due{margin:-2px 0 6px 34px;font-size:11px;color:var(--muted)}.lv-due.late{color:#ff8a8a;font-weight:600}.lv.behind .xp{box-shadow:inset 0 0 0 1px #ff6b6b}.daily .at{color:#a99be0;font-variant-numeric:tabular-nums}
.lv.won .xp span{background:linear-gradient(90deg,#1f8a54,#5ac38a)}.lv.won .lv-n{color:var(--ok)}
.party{display:grid;grid-template-columns:1fr 1fr;gap:8px}@media (max-width:420px){.party{grid-template-columns:1fr}}
.hud-card{border:1px solid #3a2f66;background:#17142a;border-radius:8px;padding:8px 10px;font-size:12px;min-width:0}.hud-card.working{border-color:var(--ok)}
.hud-who{font-weight:600;letter-spacing:.06em;display:flex;align-items:center;gap:6px}.hud-who small{margin-left:auto;font-weight:400;color:var(--muted);font-size:10.5px}
.dot{width:8px;height:8px;border-radius:50%;background:#6b6580;flex:none}.working .dot{background:var(--ok);box-shadow:0 0 8px var(--ok);animation:pulse 1.4s infinite}
.regions{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px}
.region{display:grid;gap:2px;padding:10px 12px;border-radius:10px;background:var(--surface2);border:1px solid var(--line);color:var(--ink);text-decoration:none}
.region b{font-size:22px;font-family:var(--mono)}.region span{font-size:12px;color:var(--muted)}
.region.t-bad b{color:var(--bad)}.region.t-warn b{color:var(--warn)}.region.t-ok b{color:var(--ok)}.region.t-accent b{color:var(--accent)}
.dot.bad{background:var(--bad)}
.n-need{display:block;font-size:12px;color:var(--warn);margin-top:3px;line-height:1.35}.s-check{border-color:#e2a64f88}.s-ready .n-state{color:#e8c27a}
.needs{border:1px solid #e2a64f55;background:#e2a64f0d;border-radius:12px;padding:10px 14px;margin:6px 0 12px;display:grid;gap:8px}.needs .panel-k{color:var(--warn)}.need-row a{color:var(--ink);font-weight:600}.need-row .grp{font-size:12px;color:var(--muted)}
.seats{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;margin-top:12px}.pre{white-space:pre-wrap;font-size:13.5px}
.hud-do{margin-top:4px;color:#ffb454;overflow-wrap:anywhere}.hud-last{margin-top:4px;color:var(--muted);overflow-wrap:anywhere}
@keyframes pulse{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
</style></head><body><div class="wrap">
<header class="top"><div><div class="eyebrow">WAR ROOM</div><h1>${esc(cfg.project)}</h1><div class="sub">${esc(now())}${live ? ' · live' : ' · snapshot'}</div><div class="pills">${pills}</div></div>
<nav class="tabs"><button type="button" class="on" data-go="main">Main</button>${showShelf ? `<button type="button" data-go="shelf">Shelf${shelf.length ? ` <span class="tab-n">${shelf.length}</span>` : ''}</button>` : ''}<button type="button" data-go="map">Map</button><button type="button" data-go="details">Details</button></nav></header>
<ol class="how"><li><b>1</b>Tell the commander what you want, in any words.</li><li><b>2</b>It hands each job to the right team member and checks the work.</li><li><b>3</b>You only step in to answer a question or approve a risky step (push, deploy, money, deleting).</li></ol>
<div class="pane on" id="main">${mainPane}</div>
<div class="pane" id="shelf">${shelfPane}</div>
<div class="pane" id="map">${mapPane}</div>
<div class="pane" id="details">${details}</div>
</div>
<script>
const LIVE=${live ? 'true' : 'false'};
const TOKEN=new URLSearchParams(location.search).get('t')||'';
function go(id){document.querySelectorAll('.pane').forEach(p=>p.classList.toggle('on',p.id===id));document.querySelectorAll('.tabs button').forEach(b=>b.classList.toggle('on',b.dataset.go===id));scrollTo(0,0);try{localStorage.setItem('wr-tab',id)}catch{}}
document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>go(b.dataset.go));
try{const t=localStorage.getItem('wr-tab');if(t&&document.getElementById(t))go(t)}catch{}
// The shelf: one book open at a time; the address keeps it, so a reload lands back on the same page.
function openBook(id){const b=document.getElementById('book-'+id);if(!b)return;go('shelf');document.getElementById('shelfList').hidden=true;document.querySelectorAll('.book').forEach(x=>x.hidden=x!==b);history.replaceState(null,'',location.pathname+location.search+'#shelf/'+id);scrollTo(0,0)}
function closeBook(){document.querySelectorAll('.book').forEach(x=>x.hidden=true);document.getElementById('shelfList').hidden=false;if(location.hash)history.replaceState(null,'',location.pathname+location.search);scrollTo(0,0)}
document.querySelectorAll('[data-book]').forEach(b=>b.onclick=()=>openBook(b.dataset.book));
document.querySelectorAll('[data-close-book]').forEach(b=>b.onclick=closeBook);
document.querySelectorAll('.tabs [data-go]').forEach(b=>b.addEventListener('click',()=>{if(b.dataset.go!=='shelf')closeBook()}));
document.querySelectorAll('[data-read]').forEach(b=>b.onclick=async()=>{const read=b.dataset.was!=='1';b.disabled=true;
  if(await post('/api/read',{id:b.dataset.read,read},document.getElementById('readOut-'+b.dataset.read),'war-room read --note '+b.dataset.read+(read?'':' --undo')))setTimeout(()=>location.reload(),500);else b.disabled=false});
document.querySelectorAll('[data-skill]').forEach(b=>b.onclick=async()=>{const approve=b.dataset.skillOn==="1";b.disabled=true;
  if(await post('/api/skill',{id:b.dataset.skill,approve},document.getElementById('skOut-'+b.dataset.skill),'war-room skills --id '+b.dataset.skill+(approve?' --approve':' --no')))setTimeout(()=>location.reload(),900);else b.disabled=false});
document.querySelectorAll('[data-addon]').forEach(b=>b.onclick=async()=>{const approve=b.dataset.on==="1";b.disabled=true;
  if(await post('/api/addon',{name:b.dataset.addon,approve},document.getElementById('adOut-'+b.dataset.addon),'war-room addon --name '+b.dataset.addon+(approve?' --approve':' --off')))setTimeout(()=>location.reload(),500);else b.disabled=false});
if(location.hash.startsWith('#shelf/'))openBook(decodeURIComponent(location.hash.slice(7)));
document.querySelectorAll('[data-fill]').forEach(b=>b.onclick=()=>{b.closest('.q').querySelector('textarea').value=b.dataset.fill});
const shq=s=>"'"+s.replace(/'/g,"'\\\\''")+"'";
async function post(path,body,out,fallback){
  if(!LIVE){out.className='note out';out.textContent='Copy and run in a terminal (or open this page with war-room serve to send from here):';const c=document.createElement('code');c.textContent=fallback;out.append(document.createElement('br'),c);return false}
  try{const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json','x-war-room-token':TOKEN},body:JSON.stringify(body)});const j=await r.json();if(!r.ok)throw new Error(j.error||'failed');out.className='note out ok';out.textContent='Saved. The commander has it now.';return j.result||true}
  catch(e){out.className='note out bad';out.textContent='Not saved: '+e.message;return false}}
// The one talk box: who it goes to is shown above it; tapping a team member or a question changes that.
const say=document.getElementById('say'),sayOut=document.getElementById('sayOut'),toLabel=document.getElementById('toLabel'),toReset=document.getElementById('toReset');
let target={};
function aim(t,label,hint){target=t;toLabel.textContent=label;toReset.hidden=!t.to&&!t.answer;say.placeholder=hint;document.querySelectorAll('.ask').forEach(a=>a.classList.toggle('on',a.dataset.q===t.answer));say.focus()}
toReset.onclick=()=>aim({},'Commander','Anything in your own words: a goal, an idea, a change of mind, a worry.');
document.querySelectorAll('.ask').forEach(a=>a.onclick=()=>{aim({answer:a.dataset.q},'Commander · answering '+a.dataset.q,'Your answer, any words.');if(a.dataset.sug&&!say.value)say.value=a.dataset.sug});
document.querySelectorAll('[data-to]').forEach(n=>n.onclick=()=>{const to=n.dataset.to;if(to==='commander')return toReset.onclick();aim({to},n.querySelector('.n-role').textContent+' ('+to+')','Message for '+to+' only. The commander still sees its report.');scrollTo({top:say.getBoundingClientRect().top+scrollY-120,behavior:'smooth'})});
document.getElementById('sayBtn').onclick=async e=>{const text=say.value.trim();if(!text){sayOut.className='note out bad';sayOut.textContent='Type something first.';return}
  e.target.disabled=true;const body={text,...target};
  const fallback=target.answer?'war-room answer --question '+target.answer+' --text '+shq(text):'war-room answer'+(target.to?' --to '+shq(target.to):'')+' --text '+shq(text);
  const sent=await post('/api/say',body,sayOut,fallback);
  if(sent){say.value='';sayOut.textContent=target.to?'Sent to '+target.to+(String(sent).startsWith('started')?'. It starts on it in the background.':'. It reads it in its own chat, or the next time it runs.'):sent;setTimeout(()=>{if(!say.value)location.reload()},String(sent).length>20?7000:2500)}
  e.target.disabled=false};
// No browser pop-ups: the app's built-in browser and some phone browsers block confirm() silently, so the tap did
// nothing. Approve asks on the page instead: the first tap arms the button, a second tap within 5 seconds sends.
let armed=null;
document.querySelectorAll('[data-approve]').forEach(b=>b.onclick=async()=>{const box=b.closest('.ap'),out=box.querySelector('.out'),yes=b.dataset.yes==='1';
  if(yes&&armed!==b){if(armed){armed.textContent='Approve';armed.classList.remove('armed')}armed=b;b.textContent='Tap again to approve';b.classList.add('armed');out.className='note out';out.textContent='This lets it happen once. Tap again to confirm.';
    setTimeout(()=>{if(armed===b){armed=null;b.textContent='Approve';b.classList.remove('armed');out.textContent=''}},5000);return}
  armed=null;box.querySelectorAll('button').forEach(x=>x.disabled=true);
  if(await post('/api/approve',{id:b.dataset.approve,yes},out,'war-room approve --id '+b.dataset.approve+(yes?' --yes':' --no')))setTimeout(()=>location.reload(),900);else box.querySelectorAll('button').forEach(x=>x.disabled=false)});
document.querySelectorAll('[data-tick]').forEach(b=>b.onclick=async()=>{const out=document.getElementById('tickOut'),done=b.dataset.done!=='1';b.disabled=true;
  if(await post('/api/today',{goalId:b.dataset.goal,index:Number(b.dataset.tick),text:b.dataset.text,done},out,'war-room tick --goal '+b.dataset.goal+' --item '+(Number(b.dataset.tick)+1)+(done?'':' --undo')))setTimeout(()=>location.reload(),600);else b.disabled=false});
document.querySelectorAll('[data-goal]:not([data-tick])').forEach(b=>b.onclick=async()=>{const box=b.closest('.ap'),out=box.querySelector('.out');box.querySelectorAll('button').forEach(x=>x.disabled=true);
  if(await post('/api/goal',{goalId:b.dataset.goal,choice:b.dataset.choice,mark:b.dataset.mark},out,'war-room call decide_goal '+shq(JSON.stringify({agent:'commander',goalId:b.dataset.goal,choice:b.dataset.choice,founderWords:'chose on the page'}))))setTimeout(()=>location.reload(),900);else box.querySelectorAll('button').forEach(x=>x.disabled=false)});
if(LIVE)setInterval(async()=>{try{const r=await fetch('/api/version',{headers:{'x-war-room-token':TOKEN}});const v=await r.text();if(window.__v&&v!==window.__v&&!armed&&!document.activeElement.matches('textarea')&&!document.querySelector('.book:not([hidden])'))location.reload();window.__v=v}catch{}},5000);
</script></body></html>`;
}
