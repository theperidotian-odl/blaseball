// Checks the time-of-day palettes in site/theme.js against WCAG 2.2 AA: 4.5:1 for text, 3:1 for focus rings and borders
// that carry meaning. Also checks the halfway colours of every fade. Run: node tools/contrast.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";

const src = readFileSync(new URL("../site/theme.js", import.meta.url), "utf8");
const store = {};
const ctx = { window: {}, location: { search: "" }, document: { documentElement: { style: { setProperty() {} }, setAttribute() {}, classList: { toggle() {} } }, addEventListener() {}, getElementById() { return null; } },
  localStorage: { getItem: (k) => store[k] ?? null, setItem() {}, removeItem() {} }, Intl, Date, setInterval() {}, CustomEvent: class {}, JSON, Object, Math };
vm.createContext(ctx);
vm.runInContext(src, ctx);
const P = ctx.window.Prefs;

const lum = (h) => { const c = [1, 3, 5].map((i) => { const v = parseInt(h.substr(i, 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const mix = (a, b, t) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.substr(i, 2), 16) + (parseInt(b.substr(i, 2), 16) - parseInt(a.substr(i, 2), 16)) * t).toString(16).padStart(2, "0")).join("");

const TEXT = [["ink", "bg"], ["ink", "panel"], ["ink", "stripe"], ["ink", "hover"], ["ink", "follow"], ["muted", "bg"], ["muted", "panel"], ["muted", "stripe"], ["muted", "follow"],
  ["accentInk", "accent"], ["headInk", "head"], ["chipInk", "chip"], ["accent", "panel"], ["accent", "bg"]];
const UI = [["focus", "bg"], ["focus", "panel"]];
let bad = 0, worst = 99;
function check(name, p, ink) {
  const c = { ...p, ink };
  for (const [f, b] of TEXT) { const r = ratio(c[f], c[b]); worst = Math.min(worst, r); if (r < 4.5) { bad++; console.log(`FAIL ${name}: ${f} on ${b} ${r.toFixed(2)}`); } }
  for (const [f, b] of UI) { const r = ratio(c[f], c[b]); if (r < 3) { bad++; console.log(`FAIL ${name}: ${f} on ${b} ${r.toFixed(2)}`); } }
}
for (const s of ["light", "dark"]) {
  const pal = P.palettes[s];
  const order = P.order;
  for (const b of order) check(`${s} ${b}`, pal[b], P.ink[s]);
  for (let i = 0; i < order.length; i++) {
    const a = pal[order[i]], z = pal[order[(i + 1) % order.length]];
    for (const t of [0.25, 0.5, 0.75]) check(`${s} ${order[i]}>${order[(i + 1) % order.length]} @${t}`, Object.fromEntries(Object.keys(a).map((k) => [k, mix(a[k], z[k], t)])), P.ink[s]);
  }
}
console.log(bad ? `${bad} failing pairs` : `All pairs pass (lowest text contrast ${worst.toFixed(2)}:1)`);
process.exit(bad ? 1 : 0);
