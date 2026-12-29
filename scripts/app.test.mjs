// Runs the app's own inline script on a small stand-in for the page, with a clock the test moves.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html = fs.readFileSync(new URL("../berry/index.html", import.meta.url), "utf8");
const script = html.match(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/)[1];

class Node {
  constructor(tag, text) { this.tag = tag; this.kids = []; this.attrs = {}; this.on = {}; this.style = {}; this.own = text ?? ""; this.parent = null; this.value = ""; }
  appendChild(c) { if (c.parent) c.parent.removeChild(c); c.parent = this; this.kids.push(c); return c; }
  removeChild(c) { this.kids = this.kids.filter((k) => k !== c); c.parent = null; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === "value") this.value = String(v); }
  addEventListener(k, fn) { (this.on[k] ??= []).push(fn); }
  set innerHTML(_v) { for (const k of this.kids) k.parent = null; this.kids = []; }
  set textContent(v) { this.kids = []; this.own = String(v); }
  get textContent() { return this.own + this.kids.map((k) => k.textContent).join(""); }
  get lastChild() { return this.kids.at(-1); }
  get firstChild() { return this.kids[0]; }
  get defaultValue() { return this.attrs.value ?? ""; }
  get all() { return this.kids.flatMap((k) => [k, ...k.all]); }
  contains(n) { return this === n || this.all.includes(n); }
  has(cls) { return (this.attrs.class ?? "").split(" ").includes(cls); }
  matches(sel) { return sel.split(", ").includes(this.tag); }
  fire(k) { for (const fn of this.on[k] ?? []) fn({ target: this, stopPropagation() {} }); }
}

function open({ at, log = {}, full = false }) {
  const clock = { now: new Date(at).getTime() };
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(clock.now); }
    static now() { return clock.now; }
  }
  const saved = {
    "berry:profile": JSON.stringify({ name: "J", birthYear: 1980, heightIn: 65, goalWeightLb: 140, goalRateLbPerWk: 0.7, activityBase: 1.45 }),
    "berry:foods": JSON.stringify([{ id: "f1", name: "Oats", serving: "1 cup", cals: 300, protein: 10, carbs: 50, fat: 5, fiber: 8, ironMg: 3, useCount: 1, lastUsed: at }]),
    "berry:log": JSON.stringify(log),
  };
  const app = new Node("div"), page = new Node("body"), doc = {}, win = {}, timers = [];
  page.appendChild(app);
  const listen = (on) => (k, fn) => { (on[k] ??= []).push(fn); };
  const document = {
    body: page, activeElement: null, visibilityState: "visible", addEventListener: listen(doc),
    createElement: (t) => new Node(t), createElementNS: (_n, t) => new Node(t), createTextNode: (t) => new Node("#text", t),
    querySelector: (s) => (s === "#app" ? app : page.all.find((n) => n.has(s.slice(1))) ?? null),
    querySelectorAll: () => page.all.filter((n) => n.has("screen")).flatMap((n) => n.all.filter((x) => x.tag === "input")),
  };
  const ctx = vm.createContext({
    document, Date: FakeDate, console, navigator: {}, setInterval() {}, clearTimeout: (t) => { if (t) t.off = true; },
    setTimeout: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    localStorage: { getItem: (k) => saved[k] ?? null, setItem: (k, v) => { if (full) throw new Error("QuotaExceededError"); saved[k] = v; } },
    window: { addEventListener: listen(win) },
  });
  vm.runInContext(script, ctx);
  const run = (code) => vm.runInContext(code, ctx);
  return {
    clock, saved, document, run, text: () => app.textContent,
    tap: (label) => app.all.find((n) => n.tag === "button" && n.textContent === label).fire("click"),
    input: (hint) => app.all.find((n) => n.tag === "input" && n.attrs.placeholder === hint),
    phone: (state) => { document.visibilityState = state; for (const fn of doc.visibilitychange) fn(); },
    wait: () => { for (const t of timers.splice(0)) if (!t.off && t.ms === 300) t.fn(); },
    day: (k) => JSON.parse(JSON.stringify(run("state.log")[k] ?? null)),
  };
}
const eve = "2026-12-31T21:00:00", morning = "2027-01-01T08:00:00";

test("left open on New Year's Eve, the app shows and logs to January 1 the next morning", () => {
  const a = open({ at: eve });
  a.run("route.tab = 'coach'; render()");
  a.phone("hidden");
  a.clock.now = new Date(morning).getTime();
  a.phone("visible");
  a.tap("Weights 45m");
  a.tap("good");
  assert.deepEqual(a.day("2026-12-31").activities, []);
  assert.equal(a.day("2027-01-01").activities.length, 1);
  assert.equal(a.day("2027-01-01").energyAM, 3);
  a.run("route.tab = 'today'; render()");
  assert.match(a.text(), /January 1/);
});

test("even with no redraw at midnight, a tap goes to the day it is made on", () => {
  const a = open({ at: eve });
  a.run("route.tab = 'coach'; render()");
  a.clock.now = new Date(morning).getTime();
  a.tap("Weights 45m");
  assert.deepEqual([a.day("2026-12-31").activities.length, a.day("2027-01-01").activities.length], [0, 1]);
});

test("a tap still lands after a sync replaced the day it was drawn from", () => {
  const a = open({ at: morning });
  a.run("route.tab = 'coach'; render(); state.log = JSON.parse(JSON.stringify(state.log));");
  a.tap("Weights 45m");
  assert.equal(a.day("2027-01-01").activities.length, 1);
});

test("a day change waits while something is being typed", () => {
  const a = open({ at: eve });
  a.run("route.tab = 'coach'; render()");
  assert.equal(a.run("editing()"), false);
  const box = a.input("Today's weight");
  box.value = "14";
  assert.equal(a.run("editing()"), true);
  a.clock.now = new Date(morning).getTime();
  a.phone("visible");
  assert.equal(a.input("Today's weight"), box);
});

test("food logged just before the app is closed is saved", () => {
  const a = open({ at: eve });
  a.run("logFoodEntry(state.foods[0], 1)");
  a.phone("hidden");
  assert.equal(JSON.parse(a.saved["berry:log"])["2026-12-31"].entries.length, 1);
});

test("a full phone says so and still sends the change to Dropbox", () => {
  const a = open({ at: eve, full: true });
  let kicks = 0;
  a.run("window").berrySync = { kick: () => { kicks++; } };
  a.run("logFoodEntry(state.foods[0], 1); render()");
  a.wait();
  assert.equal(kicks, 1);
  assert.match(a.text(), /Phone storage is full/);
});

test("the message after a tap survives the redraw that follows it", () => {
  const a = open({ at: morning });
  a.run("logFoodEntry(state.foods[0], 1); render()");
  assert.match(a.text(), /Added to breakfast/);
});
