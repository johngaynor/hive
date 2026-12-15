import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// The settings dialog imports Herdr's own modules, which only Herdr has. So these
// stand in for them, just enough for `Settings` to run as it does in Herdr, with
// a `cx` that fails once the call it was given for has returned, as Herdr's does.

const NO_CX = "cx is no longer valid: it was captured during an earlier call and used later. Use cx.spawn or take cx from the callback arguments instead.";

/** What the stand-ins keep, for the test to look at. */
const world: any = {};

/** An element that takes every method of the kit's, and keeps its text, colour, id and opacity. */
function element(): any {
  const node: any = { texts: [], kids: [] };
  const proxy: any = new Proxy(node, {
    get(target, name: string) {
      if (name in target) return target[name];
      if (name === "child") return (kid: any) => (target.kids.push(kid), proxy);
      if (name === "children") return (kids: any[]) => (target.kids.push(...kids), proxy);
      if (name === "when") return (condition: boolean, build: (el: any) => any) => (condition ? build(proxy) : proxy);
      if (name === "id") return (id: string) => ((target.elementId = id), proxy);
      if (name === "opacity") return (value: number) => ((target.alpha = value), proxy);
      if (name === "text_color") return (color: string) => ((target.color = color), proxy);
      return () => proxy;
    },
  });
  return proxy;
}

/** Every piece of text of the tree, with the colour of the element it is in, and every element by its id. */
function read(tree: any, color?: string, found: { texts: { text: string; color?: string }[]; ids: Map<string, any> } = { texts: [], ids: new Map() }) {
  if (typeof tree === "string") found.texts.push({ text: tree, color });
  else if (tree !== null && typeof tree === "object") {
    if (tree.elementId !== undefined) found.ids.set(tree.elementId, tree);
    for (const kid of tree.kids) read(kid, tree.color ?? color, found);
  }
  return found;
}

const kit = () => ({
  div: element,
  h_flex: element,
  v_flex: element,
  Input: { new: element },
  InputState: class {
    text = "";
    static new() {
      return new this();
    }
    value() {
      return this.text;
    }
    set_value(text: string) {
      this.text = text;
    }
    on() {}
  },
});

const STUBS: Record<string, () => object> = {
  "gpui-kit": kit,
  "gpui-base": kit,
  herdr: () => ({
    appHome: () => "/home/herdr",
    checking: () => false,
    closeOverlay() {},
    openOverlay() {},
    props: () => ({}),
    spaces: () => [{ id: "s1", name: "api", active: true }],
    exec: () => new Promise((resolve) => world.reads.push(resolve)),
    shared: (key: string) => world.kept[key],
    setShared(key: string, value: unknown) {
      world.sets.push([key, value]);
      world.kept[key] = value;
      return null;
    },
  }),
};

async function load() {
  registerHooks({
    resolve: (specifier, context, next) => (specifier in STUBS ? { url: `stub:${specifier}`, shortCircuit: true } : next(specifier, context)),
    load: (url, context, next) => {
      if (!url.startsWith("stub:")) return next(url, context);
      const names = Object.keys(STUBS[url.slice(5)]!());
      return { format: "module", shortCircuit: true, source: `const stub = globalThis.__stubs[${JSON.stringify(url.slice(5))}](); export const { ${names.join(", ")} } = stub;` };
    },
  });
  (globalThis as any).__stubs = STUBS;
  return (await import("../herdr/mods/hive/settings.js")).Settings;
}

/** A `cx` for one call: Herdr refuses it once the call has returned. Its `spawn` hands the body a `cx` that stays good. */
function context() {
  const cx: any = { open: true, notified: 0, spawned: [] as Promise<unknown>[], later: { notified: 0 } };
  cx.notify = () => {
    if (!cx.open) throw new Error(NO_CX);
    cx.notified++;
  };
  cx.spawn = (body: (cx: object) => Promise<unknown>) => cx.spawned.push(body({ notify: () => cx.later.notified++ }));
  return cx;
}

const THEME = new Proxy({}, { get: (_target, name) => String(name) });
const OK = (key: string, name: string) => ({ code: 0, stdout: JSON.stringify({ team: { key, name } }), stderr: "" });

/** Each row is what Linear answers to the first key, what is drawn then, the colour it is in, and whether the team is kept. */
const ANSWERS: [what: string, answer: object, said: string, color: string, kept: object | null][] = [
  ["a team", OK("LAB", "Lab"), "This space's team is Lab (LAB).", "muted", { s1: "LAB" }],
  ["no team", { code: 0, stdout: JSON.stringify({ team: null }), stderr: "" }, "Linear has no team with the key LAB.", "ansi1", null],
  ["no key for Linear", { code: 1, stdout: "", stderr: "Error: LINEAR_API_KEY isn't set\n" }, "LINEAR_API_KEY isn't set", "ansi1", null],
];
for (const [what, answer, said, color, kept] of ANSWERS) {
  test(`Set answers when Linear gives ${what}, is no longer dimmed, and sets a second key`, async () => {
    Object.assign(world, { reads: [], sets: [], kept: {} });
    const Settings = await load();
    const settings = new Settings();
    const shows = () => {
      const { texts, ids } = read(settings.draw(THEME));
      return { texts, opacity: ids.get("settings-set").alpha };
    };

    settings.box.set_value("lab");
    const click = context();
    settings.save(click);
    click.open = false; // The call has returned, as it does before Linear answers.
    assert.equal(shows().opacity, 0.5, "Set is dimmed while Linear is asked");
    assert.ok(shows().texts.some(({ text }) => text === "Asking Linear for the team LAB…"));

    world.reads.shift()(answer);
    await Promise.all(click.spawned);
    const after = shows();
    assert.deepEqual(after.texts.filter(({ text }) => text === said), [{ text: said, color }]);
    assert.ok(!after.texts.some(({ text }) => text.includes("no longer valid")));
    assert.equal(after.opacity, 1, "Set is no longer dimmed");
    assert.ok(click.later.notified > 0, "the dialog is drawn again once the answer is in");
    assert.deepEqual(world.sets, kept === null ? [] : [["hive-teams", kept]]);

    settings.box.set_value("ops");
    const again = context();
    settings.save(again);
    again.open = false;
    world.reads.shift()(OK("OPS", "Ops"));
    await Promise.all(again.spawned);
    const second = shows();
    assert.ok(second.texts.some(({ text, color }) => text === "This space's team is Ops (OPS)." && color === "muted"));
    assert.equal(second.opacity, 1);
    assert.deepEqual(world.kept["hive-teams"], { ...(kept ?? {}), s1: "OPS" });
  });
}
