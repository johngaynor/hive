// Stands in for the modules that only Herdr has, just enough for parts of the
// panel to run in the tests as they do in Herdr, with a `cx` that fails once the
// call it was given for has returned, as Herdr's does.

import { registerHooks } from "node:module";

const NO_CX = "cx is no longer valid: it was captured during an earlier call and used later. Use cx.spawn or take cx from the callback arguments instead.";

/** What the stand-ins keep, for a test to set and look at. `reads` has what ends each `exec`, `asked` what each was given, `hcs` what each `hc` was given, which starts a terminal "t1", `hcEnds` how each `hc` ends instead, or null, `core` how `hc -V` ends, which is in none of these, or the Error that it throws, `motion` how `defaults` ends, which reads Reduce motion of macOS, is in neither `reads` nor `asked`, and is off at first, or the Error that it throws, `motionAsked` what each `defaults` was given, `merges` how merges.ts ends, which reads what merged, is in neither `reads` nor `asked`, and found nothing at first, or a promise of that, `mergesAsked` the folders that each merges.ts was given, `written` what each `writeTextFile` was given, `unwritable` what that fails with, or null when it works, `runs` what Herdr was asked to do, `answer` what gives the answer of each, or null when each gives none, `kept` and `sets` what is shared, `space` the id of the active space, `tabs` the tabs in it, `spaces` all the spaces when there isn't just that one, `panes` and `terminals` those of Herdr, `layout` the layout, `posted` what each `notify` was given, `overlays` what each `openOverlay` was given, `closed` the overlays that `closeOverlay` was given, `props` those that the layout gives the block, or null for none, `visible` whether the window can be seen, `platform` what it runs on, `fullscreen` whether it is in full screen, `zoom` Herdr's zoom, `elements` how many elements were made, `calls` how many builder calls were made: each element made, and each method called on one, and `points` how many points the painted paths have, which only a test whose own `paint_path` adds them counts. */
export const world: any = {};

/** Starts a test with nothing read or kept, in the space s1, with a window that can be seen, in full screen. `more` is what differs. */
export function newWorld(more: object = {}): void {
  Object.assign(world, { reads: [], asked: [], hcs: [], hcEnds: null, core: { code: 0, stdout: "hc 0.1.23\n", stderr: "" }, motion: { code: 0, stdout: "0\n", stderr: "" }, motionAsked: [], merges: { code: 0, stdout: "[]\n", stderr: "" }, mergesAsked: [], written: [], unwritable: null, runs: [], answer: null, sets: [], kept: {}, space: "s1", tabs: [], spaces: null, panes: [], terminals: [], layout: null, posted: [], overlays: [], closed: [], props: null, visible: true, platform: "macos", fullscreen: true, zoom: 1, elements: 0, calls: 0, points: 0 }, more);
}

/** `method`, counted in `world.calls` each time it is called. */
function counted(method: (...args: any[]) => any): (...args: any[]) => any {
  return (...args) => {
    world.calls = (world.calls ?? 0) + 1;
    return method(...args);
  };
}

/** An element that takes every method of the kit's, and keeps its text, colour, the size of its text as `textSize`, whether it is bold, whether `font_medium` makes it a little so as `medium`, font, background, border colour as `edge`, how wide `border_1` makes the border as `edgeWide`, and how wide `border_t` makes the one at its top as `edgeTop` and `border_l` the one at its left as `edgeLeft`, whether `border_dashed` dashes it as `edgeDashed`, width, height, both as `side` when `size` gives them, whether it is as big as what it is in as `whole`, whether it is placed apart from what is beside it as `apartFromFlow`, whether what is in it and so placed goes by its corner as `holds`, the gap between what is in it as `apart`, or as `apartAcross` when `gap_x` gives it and `apartDown` when `gap_y` does, how round its corners are as `corner`, whether `rounded_full` makes it a circle as `round`, place as `atLeft`, `atRight` and `atTop`, padding at the left that `pl` gives as `padLeft`, at the right that `pr` gives as `padRight`, at the top that `pt` gives as `padTop`, at the bottom that `pb` gives as `padBottom` and at each side that `px` gives as `padAcross`, which way `flex_col` and `flex_col_reverse` stack what is in it, "down" or "up", as `stacked`, whether `justify_center` centres that as `centred`, whether `items_center` centres it the other way as `middled`, whether `items_start` has it begin at the start that way, such as the top of a row, as `fromStart`, whether `items_stretch` has it be as big that way as what it is in, such as as high as a row, as `stretched`, whether what is in it wraps as `wraps`, least width as `leastWide`, least height as `leastHigh`, most width as `mostWide`, most height as `mostHigh`, whether `h_full` makes it as high as what it is in as `fullHigh`, whether it neither grows nor shrinks as `fixed`, whether `flex_1` has it take the room that is left as `grows`, whether `w_full` makes it as wide as what it is in as `spans`, cuts off what is outside it as `clips`, cuts its text on one line as `cut`, scrolls sideways as `scrollsX` and up and down as `scrollsY`, whether its text can be selected, to copy it, as `selects`, id, opacity, tooltip, what a click does, what a press of the mouse on it does, as `press`, and of which button, as `pressButton`, what a key pressed in it does, as `keyDown`, what the wheel or the trackpad does over it, as `wheel`, what it does when it gets another size, as `sized`, the focus handle that stands for it, as `tracks`, what the pointer coming onto it or leaving it does, as `hover`, what changes its look under the pointer, as `hovered`, whether the pointer is a hand over it as `pointer`, and for a path the points that `move_to` and `line_to` give, as `through`, the points of each `add_polygon`, as `polygons`, and its dashes, as `dashes`. */
function element(): any {
  world.elements = (world.elements ?? 0) + 1;
  world.calls = (world.calls ?? 0) + 1;
  const node: any = { texts: [], kids: [] };
  const proxy: any = new Proxy(node, {
    get(target, name: string) {
      if (name in target) return target[name];
      return counted(method(target, name));
    },
  });
  /** What the method `name` of the element does. */
  function method(target: any, name: string): (...args: any[]) => any {
    if (name === "child") return (kid: any) => (target.kids.push(kid), proxy);
    if (name === "children") return (kids: any[]) => (target.kids.push(...kids), proxy);
    if (name === "when") return (condition: boolean, build: (el: any) => any) => (condition ? build(proxy) : proxy);
    if (name === "id") return (id: string) => ((target.elementId = id), proxy);
    if (name === "opacity") return (value: number) => ((target.alpha = value), proxy);
    if (name === "text_color") return (color: string) => ((target.color = color), proxy);
    if (name === "text_size") return (size: number) => ((target.textSize = size), proxy);
    if (name === "font_semibold") return () => ((target.bold = true), proxy);
    if (name === "font_bold") return () => ((target.heavy = true), proxy); // Which is bolder than font_semibold.
    if (name === "font_medium") return () => ((target.medium = true), proxy);
    if (name === "font_family") return (font: string) => ((target.font = font), proxy);
    if (name === "bg") return (color: string) => ((target.fill = color), proxy);
    if (name === "w") return (width: number | string) => ((target.wide = width), proxy);
    if (name === "h") return (height: number | string) => ((target.high = height), proxy);
    if (name === "size") return (side: number) => ((target.side = side), proxy);
    if (name === "size_full") return () => ((target.whole = true), proxy);
    if (name === "absolute") return () => ((target.apartFromFlow = true), proxy);
    if (name === "relative") return () => ((target.holds = true), proxy);
    if (name === "gap") return (apart: number) => ((target.apart = apart), proxy);
    if (name === "gap_x") return (apart: number) => ((target.apartAcross = apart), proxy);
    if (name === "gap_y") return (apart: number) => ((target.apartDown = apart), proxy);
    if (name === "rounded") return (corner: number) => ((target.corner = corner), proxy);
    if (name === "rounded_full") return () => ((target.round = true), proxy);
    if (name === "left") return (left: number) => ((target.atLeft = left), proxy);
    if (name === "top") return (top: number) => ((target.atTop = top), proxy);
    if (name === "right") return (right: number) => ((target.atRight = right), proxy);
    if (name === "pt") return (top: number) => ((target.padTop = top), proxy);
    if (name === "pb") return (bottom: number) => ((target.padBottom = bottom), proxy);
    if (name === "flex_col") return () => ((target.stacked = "down"), proxy);
    if (name === "flex_col_reverse") return () => ((target.stacked = "up"), proxy);
    if (name === "justify_center") return () => ((target.centred = true), proxy);
    if (name === "items_center") return () => ((target.middled = true), proxy);
    if (name === "items_start") return () => ((target.fromStart = true), proxy);
    if (name === "items_stretch") return () => ((target.stretched = true), proxy);
    if (name === "min_h") return (height: number) => ((target.leastHigh = height), proxy);
    if (name === "min_w") return (width: number) => ((target.leastWide = width), proxy);
    if (name === "flex_none") return () => ((target.fixed = true), proxy);
    if (name === "flex_1") return () => ((target.grows = true), proxy);
    if (name === "w_full") return () => ((target.spans = true), proxy);
    if (name === "overflow_hidden") return () => ((target.clips = true), proxy);
    if (name === "overflow_x_scroll") return () => ((target.scrollsX = true), proxy);
    if (name === "overflow_y_scrollbar") return () => ((target.scrollsY = true), proxy);
    if (name === "overflow_scroll") return () => ((target.scrollsX = target.scrollsY = true), proxy);
    if (name === "selectable") return (can: boolean) => ((target.selects = can), proxy);
    if (name === "h_full") return () => ((target.fullHigh = true), proxy);
    if (name === "max_w") return (width: number) => ((target.mostWide = width), proxy);
    if (name === "max_h") return (height: number) => ((target.mostHigh = height), proxy);
    if (name === "pl") return (left: number) => ((target.padLeft = left), proxy);
    if (name === "pr") return (right: number) => ((target.padRight = right), proxy);
    if (name === "px") return (across: number) => ((target.padAcross = across), proxy);
    if (name === "flex_wrap") return () => ((target.wraps = true), proxy);
    if (name === "truncate") return () => ((target.cut = true), proxy);
    if (name === "tooltip") return (text: string) => ((target.tip = text), proxy);
    if (name === "on_click") return (click: (event: object, cx: object) => void) => ((target.click = click), proxy);
    if (name === "on_mouse_down") return (button: string, press: (event: object, cx: object) => void) => ((target.press = press), (target.pressButton = button), proxy);
    if (name === "on_key_down") return (keyDown: (event: { key: string }, cx: object) => void) => ((target.keyDown = keyDown), proxy);
    if (name === "on_scroll_wheel") return (wheel: (event: { delta: { x: number; y: number } }, cx: object) => void) => ((target.wheel = wheel), proxy);
    if (name === "on_size_change") return (sized: (size: { width: number; height: number }, cx: object) => void) => ((target.sized = sized), proxy);
    if (name === "track_focus") return (handle: object) => ((target.tracks = handle), proxy);
    if (name === "on_hover") return (hover: (hovered: boolean, cx: object) => void) => ((target.hover = hover), proxy);
    if (name === "cursor_pointer") return () => ((target.pointer = true), proxy);
    if (name === "hover") return (style: (el: any) => any) => ((target.hovered = style), proxy);
    if (name === "border_color") return (color: string) => ((target.edge = color), proxy);
    if (name === "border_1") return () => ((target.edgeWide = 1), proxy);
    if (name === "border_t") return (width: number) => ((target.edgeTop = width), proxy);
    if (name === "border_l") return (width: number) => ((target.edgeLeft = width), proxy);
    if (name === "border_dashed") return () => ((target.edgeDashed = true), proxy);
    if (name === "move_to" || name === "line_to") return (x: number | string, y: number | string) => ((target.through = [...(target.through ?? []), [x, y]]), proxy);
    if (name === "add_polygon") return (points: [string, string][]) => ((target.polygons = [...(target.polygons ?? []), points]), proxy);
    if (name === "dash_array") return (dashes: number[]) => ((target.dashes = dashes), proxy);
    return () => proxy;
  }
  return proxy;
}

/** An element that also keeps which way it lays out what is in it, as `stacked`: "across" for h_flex and "down" for v_flex. */
function laidOut(stacked: "across" | "down"): any {
  const drawn = element();
  drawn.stacked = stacked;
  return drawn;
}

/** An element that also keeps which file it draws, as an icon or a picture. */
function drawing(file: string): any {
  const drawn = element();
  drawn.file = file;
  return drawn;
}

/** A path that is drawn as a line, which also keeps how thick that is. */
function stroke(thick: number): any {
  const drawn = element();
  drawn.thick = thick;
  return drawn;
}

/** A box to type in, which also keeps the InputState that has its text, as `box`. */
function input(box: object): any {
  const drawn = element();
  drawn.box = box;
  return drawn;
}

/** Every piece of text of the tree, with the colour of the element it is in, every element by its id, and the backgrounds in the order they are drawn. */
export function read(tree: any, color?: string, found: { texts: { text: string; color?: string }[]; ids: Map<string, any>; fills: string[] } = { texts: [], ids: new Map(), fills: [] }) {
  if (typeof tree === "string") found.texts.push({ text: tree, color });
  else if (tree !== null && typeof tree === "object") {
    if (tree.elementId !== undefined) found.ids.set(tree.elementId, tree);
    if ("fill" in tree) found.fills.push(tree.fill); // Any name that isn't there reads as a method of the kit's.
    for (const kid of tree.kids) read(kid, "color" in tree ? tree.color : color, found);
  }
  return found;
}

const kit = () => ({
  View: class {},
  div: element,
  svg: drawing,
  image: drawing,
  h_flex: () => laidOut("across"),
  v_flex: () => laidOut("down"),
  PathBuilder: { fill: element, stroke },
  TextView: { new: element, markdown: (id: string, text: string) => element().id(id).child(text) },
  Input: { new: input },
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
    /** What it does on each event, by the event's name. */
    handlers: Record<string, (event: object, cx: object) => void> = {};
    on(event: string, handler: (event: object, cx: object) => void) {
      this.handlers[event] = handler;
    }
    masked = false;
    set_masked(masked: boolean) {
      this.masked = masked;
    }
  },
});

const STUBS: Record<string, () => object> = {
  "gpui-kit": kit,
  "gpui-base": kit,
  herdr: () => ({
    appHome: () => "/home/herdr",
    home: () => "/home",
    checking: () => false,
    closeOverlay: (id: unknown) => void world.closed.push(id),
    openOverlay: (asked: object) => void world.overlays.push(asked),
    props: () => world.props ?? {},
    settings: () => ({ zoom: world.zoom ?? 1 }),
    layout: () => world.layout,
    notify: (asked: object) => `n${world.posted.push(asked)}`,
    focused: () => null,
    theme: () => THEME,
    panes: () => world.panes,
    terminals: () => world.terminals,
    run: (...asked: unknown[]) => {
      world.runs.push(asked);
      return world.answer?.(...asked);
    },
    hc: async (...asked: unknown[]) => {
      if ((asked[0] as string[])[0] === "-V") {
        if (world.core instanceof Error) throw world.core;
        return world.core;
      }
      world.hcs.push(asked);
      return world.hcEnds ?? { code: 0, stdout: JSON.stringify({ address: "t1" }), stderr: "" };
    },
    window: () => ({ visible: world.visible, platform: world.platform ?? "macos", fullscreen: world.fullscreen ?? true }),
    spaces: () => world.spaces ?? [{ id: world.space, name: "api", active: true, tabs: world.tabs }],
    exec: (...asked: unknown[]) => {
      if (asked[0] === "defaults") {
        world.motionAsked.push(asked);
        return world.motion instanceof Error ? Promise.reject(world.motion) : Promise.resolve(world.motion);
      }
      const [script, ...folders] = (asked[1] ?? []) as string[];
      if (script === "/home/herdr/mods/hive/merges.ts") {
        world.mergesAsked.push(folders);
        return Promise.resolve(world.merges);
      }
      world.asked.push(asked);
      return new Promise((resolve) => world.reads.push(resolve));
    },
    writeTextFile: async (...asked: unknown[]) => {
      world.written.push(asked);
      if (world.unwritable !== null) throw new Error(world.unwritable);
      return null;
    },
    shared: (key: string) => world.kept[key],
    setShared(key: string, value: unknown) {
      world.sets.push([key, value]);
      world.kept[key] = value;
      return null;
    },
  }),
};

/** Has the imports after it get the stand-ins. A part of the panel is imported once this has been called. */
export function fakeHerdr(): void {
  if ((globalThis as any).__stubs !== undefined) return;
  (globalThis as any).__stubs = STUBS;
  registerHooks({
    resolve: (specifier, context, next) => (specifier in STUBS ? { url: `stub:${specifier}`, shortCircuit: true } : next(specifier, context)),
    load: (url, context, next) => {
      if (!url.startsWith("stub:")) return next(url, context);
      const names = Object.keys(STUBS[url.slice(5)]!());
      return { format: "module", shortCircuit: true, source: `const stub = globalThis.__stubs[${JSON.stringify(url.slice(5))}](); export const { ${names.join(", ")} } = stub;` };
    },
  });
}

/** A `cx` for one call: Herdr refuses it once the call has returned. Its `spawn` hands the body a `cx` that stays good. `timers` are those it was asked for, and `stopped` says whether an event was kept from what is around the element. A handle that its `focus_handle` makes counts in `focused` how often it was given the focus. */
export function context() {
  const cx: any = { open: true, notified: 0, spawned: [] as Promise<unknown>[], later: { notified: 0 }, timers: [] as { ms: number; tick: (cx: object) => void }[] };
  cx.notify = () => {
    if (!cx.open) throw new Error(NO_CX);
    cx.notified++;
  };
  cx.spawn = (body: (cx: object) => Promise<unknown>) => cx.spawned.push(body({ notify: () => cx.later.notified++, spawn: cx.spawn }));
  cx.stop_propagation = () => void (cx.stopped = true);
  cx.focus_handle = () => {
    const handle = { focused: 0, focus: () => void handle.focused++ };
    return handle;
  };
  cx.opened = [] as string[];
  cx.open_url = (url: string) => void cx.opened.push(url);
  const note = (ms: number, tick: (cx: object) => void) => cx.timers.push({ ms, tick });
  cx.timer = { every: note, after: note };
  return cx;
}

/** Has the reads that main.js starts besides that of the cards, of the limits and of what is rented, fail, and forgets them, right after its `init`. */
export function onlyCards(): void {
  for (let i = world.asked.length - 1; i >= 0; i--) {
    if (world.asked[i][1][0].endsWith("/cards.ts")) continue;
    world.asked.splice(i, 1);
    world.reads.splice(i, 1)[0]({ code: 1, stdout: "", stderr: "Error: it isn't read here" });
  }
}

/** The colours of a theme, each by its own name. */
export const THEME = new Proxy({}, { get: (_target, name) => String(name) });
