// War Room progress for one project. The numbers come from data.json (the feed), which `war-room widget` writes from the war room.
const FULL = { maxWidth: "infinity", maxHeight: "infinity" };
const system = ({ ground = { light: "#FFFFFF", dark: "#1F1F1F" }, well = { light: "#F4F4F4", dark: "#2C2C2C" }, ink = { light: "#1A1A1A", dark: "#EFEFEF" }, gray = { light: "#1A1A1AB3", dark: "#EFEFEFB3" }, accent = ink, muted = { light: "#1A1A1A9E", dark: "#EFEFEF8C" } } = {}) => {
  const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: ink, lineLimit: 1, ...o });
  return { ground, well, ink, gray, accent, muted, t, second: (s, font = 15, o = {}) => t(s, font, "regular", { color: gray, ...o }),
    hero: (label, value, font = 34, o = {}) => VStack({ align: "leading", spacing: 2 }, t(label, 15, "regular", { color: gray }), t(value, font, "bold", { contentTransition: "numericText", accentable: true, ...o })),
    root: { containerBackground: { linear: [ground, ground] }, tint: accent, color: ink, lineGap: 3, padding: 4, ...FULL } }; };

const { t, second, hero, root, accent, well } = system({ ground: { light: "#930660", dark: "#61073F" }, well: { light: "#79014E", dark: "#49022E" }, ink: { light: "#FFFFFF", dark: "#FFFFFF" }, gray: { light: "#FFFFFFC7", dark: "#FFFFFFB8" }, accent: { light: "#FED2A0", dark: "#FED2A0" }, muted: { light: "#FFFFFFBF", dark: "#FFFFFF9E" } });
const LEFT = { maxWidth: "infinity", frameAlign: "leading" }, STEPS = 8;
const txt = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : ""), num = (v, hi = 100000) => (Number.isFinite(v) ? Math.min(Math.max(Math.round(v), 0), hi) : 0);

// The feed can be missing or shorter than the sample: take only what has the right type.
const clean = d => ({ at: txt(d.at, 30), name: txt(d.name, 20) || "Launch", pct: num(d.pct, 100), done: num(d.done), total: num(d.total), approve: num(d.approve, 99), chats: num(d.chats, 99), review: num(d.review, 99),
  steps: (Array.isArray(d.steps) ? d.steps : []).slice(0, STEPS).map(x => ({ t: txt(x?.t, 18), p: num(x?.p, 100) })) });
const waitText = d => (d.approve + d.chats ? d.approve + " to approve" : "Nothing waits");
const ladder = (d, h) => Dots({ data: Array.from({ length: STEPS }, (_, i) => (d.steps[i] ? d.steps[i].p / 100 : 0)), columns: STEPS, gap: 0.3, shape: "circle", color: accent, maxWidth: "infinity", height: h });
const needs = d => VStack({ align: "trailing", spacing: 6 }, t(waitText(d), 15, "semibold"), second(d.chats + " chats need you", 13));
const top = (d, font, dots, side) => VStack({ align: "leading", spacing: 8, ...LEFT }, HStack({ align: "top", ...LEFT }, hero(d.name, d.pct + "%", font), side ? [Spacer(), needs(d)] : null), ladder(d, dots));
const box = (n, label) => VStack({ align: "leading", spacing: 2, padding: 12, background: well, cornerRadius: "concentric", ...LEFT }, t(n, 28, "bold", { contentTransition: "numericText" }), second(label, 15));
const counters = d => HStack({ spacing: 8, ...LEFT }, box(d.approve, "approve"), box(d.chats, "chats"), box(d.review, "check"));
const stepList = (d, h, title) => List({ id: "steps", spacing: 0 }, Header({ height: 32 }, t(title, 17, "semibold", LEFT)),
  d.steps.map(x => HStack({ spacing: 8, height: h, ...LEFT }, t(x.p + "%", 13, "semibold", { width: 40, frameAlign: "trailing", color: accent }), t(x.t, 13, "regular", LEFT), ZStack({ align: "leading", width: 48, height: 6 }, Capsule({ fill: { color: accent, opacity: 0.25 }, width: 48, height: 6 }), Capsule({ fill: accent, width: Math.max(6, 48 * x.p / 100), height: 6 })))));

widget = {
  layout: 2,
  initialState: { d: null },
  refreshMinutes: 60,
  async load(ctx) { const d = storage.get("data", null); if (d && typeof d === "object") ctx.state.d = clean(d); },
  render(ctx) {
    const f = ctx.family, d = ctx.state.d;
    if (!d) return VStack({ ...root, align: "leading", spacing: 8 }, Icon("rocket-launch", { font: 28, color: accent, label: "Launch" }), Spacer(), t("No data yet", f === "small" ? 15 : 20, "bold", { lineLimit: 2, minScale: 0.7 }), second("Ask in Claude", 13));
    if (f === "small") return List({ ...root, id: "steps", spacing: 0 }, Header({ height: 32 }, t(d.pct + "%", 17, "semibold", LEFT)),
      d.steps.map(x => VStack({ align: "leading", spacing: 6, height: 82, ...LEFT }, t(x.t, 13, "semibold", { lineLimit: 2, textAlign: "leading", ...LEFT }), second(x.p ? x.p + "% done" : "Not started", 13, LEFT), Spacer({ minLength: 0 }), second(d.approve + " waiting", 13, LEFT))));
    if (f === "medium") return HStack({ ...root, padding: { horizontal: 4, bottom: 4 }, align: "top", spacing: 16 }, VStack({ align: "leading", spacing: 8, width: 118 }, top(d, 34, 14), Spacer(), second(waitText(d), 13, LEFT)),
      List({ id: "steps", spacing: 0 }, Header({ height: 32 }, t(d.steps.length + " steps", 15, "semibold", LEFT)), d.steps.map(x => VStack({ align: "leading", spacing: 4, height: 45, ...LEFT }, t(x.t, 13, "semibold", LEFT), second(x.p ? x.p + "% done" : "Not started", 13, LEFT)))));
    if (f === "large") return VStack({ ...root, padding: { horizontal: 4, bottom: 4 }, align: "leading", spacing: 10 }, top(d, 34, 20, true), stepList(d, Math.floor((ctx.height - 174) / 8), d.steps.length + " steps"));
    if (f === "extraWide") return HStack({ ...root, padding: { horizontal: 4, bottom: 4 }, align: "top", spacing: 32 }, VStack({ align: "leading", spacing: 16, width: 330 }, top(d, 48, 24, false), needs(d), Spacer(), counters(d)), VStack({ ...FULL }, stepList(d, Math.floor((ctx.height - 76) / 8), d.steps.length + " steps")));
    return VStack({ ...root, padding: { horizontal: 4, bottom: 4 }, align: "leading", spacing: 14 }, top(d, 48, 24, true), counters(d), stepList(d, Math.floor((ctx.height - 292) / 8), d.steps.length + " steps"));
  },
  extraWide: ctx => widget.render({ ...ctx, family: "extraWide" }),
  lockScreen: {
    circular: ctx => Gauge({ value: ctx.state.d?.pct || 0, max: 100, valueLabel: String(ctx.state.d?.pct || 0), label: "Launch", style: "circularCapacity" }),
    rectangular: ctx => VStack({ align: "leading", spacing: 0, ...LEFT }, Text("Forge launch", { font: 15, weight: "semibold", lineLimit: 1 }), Text((ctx.state.d?.pct || 0) + "% done", { font: 15, lineLimit: 1 }), Text(ctx.state.d ? waitText(ctx.state.d) : "Waiting", { font: 15, lineLimit: 1 })),
    inline: ctx => Text("Launch " + (ctx.state.d?.pct || 0) + "% · " + Math.min(ctx.state.d?.approve || 0, 99) + " waiting", { lineLimit: 1 }),
  },
};
