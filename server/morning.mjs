// What the founder reads about the day: each project in a few lines, the reminders of the coming week, and in the morning
// also what is stuck. For Telegram, and for the Talk thread when Telegram is off (rounds.mjs). No model runs here.
const WEEK = 7 * 86400e3;

// Half of an emoji at a cut makes Telegram refuse the whole message.
export const whole = (t) => t.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
export const short = (t, n = 80) => { const one = String(t ?? '').replace(/\s+/g, ' ').trim(); return one.length > n ? `${whole(one.slice(0, n))}…` : one; };

// A way of working somebody proposed (ways.mjs) is not counted: it waits for a quiet moment.
export const toApprove = (rooms) => rooms.reduce((n, r) => n + r.approvals.filter((a) => !a.way).length, 0);
const waitsIn = (rooms) => toApprove(rooms) + rooms.reduce((n, r) => n + (r.waiting || []).length, 0);
export const mainOf = (rooms) => (rooms.find((r) => r.project.goal) || rooms[0]).project;

const daysText = (n) => (n <= 0 ? '今日' : n === 1 ? '聽日' : `${n}日後`);
const SOON = 2;
const soonLine = (soon = []) => (soon.length ? `⏰ ${soon.slice(0, SOON).map((m) => `${daysText(m.days)}到期：${short(m.title, 40)}`).join('；')}${soon.length > SOON ? `；仲有 ${soon.length - SOON} 個` : ''}` : '');

// One project in a few lines: what it is, how far, what is late or nearly due (of every goal under way), what comes next,
// and how much waits for the founder.
export function card({ name, rooms }) {
  const { goal, groups, next, soon, late: lateAll = groups?.late || [], card: about } = mainOf(rooms);
  const late = lateAll.map((m) => short(m.title, 40));
  const n = waitsIn(rooms);
  const head = goal
    ? `${goal.pct}%（${goal.done}/${goal.total}）${late.length ? ` · 落後：${late.slice(0, 3).join('、')}${late.length > 3 ? `，仲有 ${late.length - 3} 個` : ''}` : ''}`
    : `未有目標 · ${rooms.flatMap((r) => r.project.working).length} 個 chat 做緊`;
  return [
    `【${name}】${about ? `${short(about.what, 100)}${about.guess ? '（估嘅）' : ''}\n` : ''}${head}`,
    soonLine(soon),
    [next && `下一步：${short(next, 100)}`, n ? `${n} 樣等你` : '冇嘢等你'].filter(Boolean).join(' · '),
  ].filter(Boolean).join('\n');
}

// Those of the next seven days, numbered: Telegram's buttons under them use the same numbers.
export const thisWeek = (reminders, nowMs) => reminders.filter((r) => r.ms <= nowMs + WEEK).slice(0, 8);

// projects: [{ name, rooms }]; reminders: comingReminders() with "when", its time in words (hub.mjs).
export function todayText(projects, reminders, nowMs) {
  const list = thisWeek(reminders, nowMs);
  return [
    projects.map(card).join('\n\n') || '未有項目。',
    list.length ? `⏰ 會提你：\n${list.map((r, i) => `${i + 1}. ${r.when}：${short(r.words)}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
}

// jobs: the names of scheduled jobs that keep failing. advice: what the secretary would do first, when it was asked.
export function briefText({ projects, reminders = [], jobs = [], advice = '', nowMs }) {
  const stuck = projects.flatMap(({ name, rooms }) => rooms.flatMap((r) => (r.waiting || []).filter((w) => w.kind === 'task').map((w) => `• 【${name}】${short(w.title || w.who, 60)}`)));
  const ways = projects.flatMap(({ rooms }) => rooms.flatMap((r) => r.approvals.filter((a) => a.way))).length;
  return [
    '🌅 早晨',
    todayText(projects, reminders, nowMs),
    [stuck.length && `🛑 卡住咗，等你話點做：\n${stuck.slice(0, 6).join('\n')}${stuck.length > 6 ? `\n…仲有 ${stuck.length - 6} 個` : ''}`,
      jobs.length && `🔁 定時工作連續失敗緊：${jobs.slice(0, 6).map((t) => `「${short(t, 40)}」`).join('、')}${jobs.length > 6 ? `，仲有 ${jobs.length - 6} 個` : ''}`].filter(Boolean).join('\n'),
    advice,
    ways && `💡 有${ways > 1 ? ` ${ways} 個` : '個'}做法想記低，得閒先睇。`,
  ].filter(Boolean).join('\n\n');
}
