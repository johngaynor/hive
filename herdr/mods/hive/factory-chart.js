// A factory as a flowchart, from its graph alone, where flow.js says each part goes:
// a head line with the factory as hive calls it, and under it the chart, or what is
// wrong with the factory when it can't be used. The tile Factory of V3's view
// Settings, which factory-tile.js draws, has it.
import { PathBuilder, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { layoutOf } from "./flow.js";

const MONO = "JetBrains Mono";
const CLICK = "Click a factory to draw it";
/** A step with gates has one. */
const DIAMOND = PathBuilder.fill().move_to("50%", "0%").line_to("100%", "50%").line_to("50%", "100%").line_to("0%", "50%").close().build();

/** A step of a graph for the samples of what draws a chart, with what `more` changes. */
const step = (name, more = {}) => ({ name, agent: "foreman", main: true, model: "opus", web: false, may: "change", card: "", gates: [], ...more });
/** As graphOf gives hive's default. */
export const DEFAULT = {
  name: "Default",
  steps: [step("research", { web: true, may: "edit" }), step("plan", { gates: [{ name: "approve-plan", prompt: "Approve the plan, or say what to change.", outputs: "Approved, or what to change.", when: "The card has the label approve-plan of the group Flow.", label: "Flow/approve-plan" }] }), step("build"), step("review", { agent: "reviewer", main: false, may: "read" }), step("pr", { model: "sonnet", card: "Flow/research" })],
  starts: [{ step: "research", label: "Flow/research" }, { step: "plan" }],
  edges: [
    { from: "research", to: "plan", when: "The human approved something." },
    { from: "research", to: "end", when: "The human approved nothing." },
    { from: "plan", to: "build" },
    { from: "build", to: "review" },
    { from: "review", to: "pr", when: "Nothing must be fixed." },
    { from: "review", to: "build", when: "Something must be fixed." },
    { from: "pr", to: "end", when: "The pull request is open and has all of the work." },
    { from: "pr", to: "review", when: "You settled a conflict or fixed a failed check and have not pushed it." },
  ],
};
/** A step with a gate and every badge. */
export const GATED = {
  name: "Gated",
  steps: [
    step("build", { model: "", web: true, may: "edit", card: "Flow/research", gates: [{ name: "lint", prompt: "Run the linter.", outputs: "What it said." }, { name: "types", prompt: "Check the types.", outputs: "What it said.", label: "Flow/typed" }] }),
    step("check", { agent: "checker", main: false, model: "sonnet", may: "read" }),
  ],
  starts: [{ step: "build" }],
  edges: [{ from: "build", to: "check" }, { from: "check", to: "end", when: "It passed." }, { from: "check", to: "build", when: "It failed." }],
};
/** One whose back edges are chips, since a step has one to itself, and with a label on a chip and on an edge between two steps. Its edit is inside a step of its worker's. */
export const LOOPS = {
  name: "Loops",
  steps: [step("draft"), step("edit", { agent: "editor", main: false, sharedWithin: "polish" })],
  starts: [{ step: "draft" }],
  edges: [{ from: "draft", to: "draft", label: "Flow/slow", when: "It isn't done." }, { from: "draft", to: "edit", label: "Flow/fast" }, { from: "edit", to: "end", when: "It reads well." }, { from: "edit", to: "draft", when: "It needs more." }],
};

/** The parts of the chart of `factory`, one under the other: its head line, and then its flowchart in a box that `fit` has scroll, or what is wrong with it when it can't be used. With no factory, as null, it is only that none is drawn. */
export function chartParts(t, id, factory, fit) {
  if (factory === null) return [div().id(`${id}-none`).text_color(t.dim).child(CLICK)];
  const title = div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child(factory.called);
  if (factory.problems !== undefined) {
    return [title, v_flex().id(`${id}-problems`).flex_none().gap(2).text_color(t.ansi1)
      .child(div().child("can't be used"))
      .children(factory.problems.map((problem) => div().child(`- ${problem}`)))];
  }
  const graph = { steps: [], starts: [], edges: [], ...factory.graph };
  const layout = layoutOf(graph);
  const { width, height } = layout;
  const x = (at) => `${(100 * at) / width}%`;
  const y = (at) => `${(100 * at) / height}%`;
  const over = (path, color) => div().absolute().left(0).top(0).size_full().child(paint(path, color));
  const color = (kind) => (kind === "back" ? t.dim : t.muted);
  const line = ({ points }) => points.slice(1).reduce((path, [px, py]) => path.line_to(x(px), y(py)), PathBuilder.stroke(1.5).move_to(x(points[0][0]), y(points[0][1]))).build();
  const head = ({ head: [a, b, c] }) => PathBuilder.fill().move_to(x(a[0]), y(a[1])).line_to(x(b[0]), y(b[1])).line_to(x(c[0]), y(c[1])).close().build();
  return [title, fit(div().id(`${id}-scroll`).w_full())
    .child(div().relative().flex_none().w(width).h(height).text_size(10)
      .children(layout.edges.flatMap((edge) => [over(line(edge), color(edge.kind)), over(head(edge), color(edge.kind))]))
      .child(mark(t, `${id}-start`, layout.start, "start", true))
      .child(mark(t, `${id}-end`, layout.end, "end", false))
      .children(layout.boxes.map((place, i) => stepBox(t, `${id}-step-${i}`, place, graph.steps[i], layout.chips?.[place.name] ?? [])))
      .children(layout.edges.flatMap((edge, i) => words(t, `${id}-edge-${i}`, edge))))];
}

/** The start, a dot, or the end, a ring, with its name below it. */
function mark(t, id, { x, y, w, h }, name, filled) {
  const dot = div().id(id).absolute().left(x).top(y).w(w).h(h).rounded_full();
  return div().absolute().left(0).top(0).size_full()
    .child(filled ? dot.bg(t.accent) : dot.border_2().border_color(t.accent))
    .child(h_flex().absolute().left(x - 10).top(y + h + 2).w(w + 20).justify_center().text_color(t.dim).child(name));
}

/** A step: its name, a diamond when it has gates, its agent and whose session, its model, its badges, and its edges back when they are chips. */
function stepBox(t, id, { x, y, w, h }, { name, agent, main, sharedWithin, model, web, may, card, gates }, chips) {
  const badges = [web ? "web" : null, may === "change" ? null : `may: ${may}`, card === "" ? null : `card ${card}`].filter((badge) => badge !== null);
  return v_flex().id(id).absolute().left(x).top(y).w(w).h(h).px(8).py(6).gap(2).overflow_hidden().rounded(4).border_1().border_color(t.border).bg(t.background).text_size(11)
    .child(h_flex().gap(6).items_center()
      .child(div().min_w(0).truncate().font_family(MONO).font_semibold().text_color(t.foreground).child(name))
      .when(gates.length > 0, (el) => el.child(div().id(`${id}-gates`).flex_none().size(10).tooltip(`gates: ${gates.map((gate) => (gate.label === undefined ? gate.name : `${gate.name} (${gate.label})`)).join(", ")}`).child(paint(DIAMOND, t.accent)))))
    .child(h_flex().gap(6)
      .child(div().min_w(0).truncate().text_color(t.muted).child(agent))
      .child(sharedWithin === undefined
        ? div().flex_none().text_color(t.dim).child(main ? "main session" : "fresh session")
        : div().id(`${id}-session`).flex_none().text_color(t.dim).tooltip(`${agent} carries on its session within ${sharedWithin}`).child("shared session")))
    .child(div().truncate().text_color(t.muted).child(model === "" ? "default model" : model))
    .child(h_flex().gap(4).flex_wrap().children(badges.map((badge) => div().flex_none().px(4).rounded(3).border_1().border_color(t.border).text_size(10).text_color(t.dim).child(badge))))
    .children(chips.map(({ to, label, when }, i) => {
      const says = saidOf({ label, when });
      const text = `back to ${to}${says === "" ? "" : `: ${says}`}`;
      return div().id(`${id}-chip-${i}`).truncate().px(4).rounded(3).bg(t.surface).text_size(10).text_color(t.dim).tooltip(text).child(text);
    }));
}

/** What an edge says: its label and its when, those that it has. */
const saidOf = ({ label, when }) => [label, when].filter((part) => part !== undefined).join(" · ");

/** What an edge says, where flow.js puts it, or nothing. */
function words(t, id, { kind, label, when, labelAt: { x, y, w, h } }) {
  const text = saidOf({ label, when });
  if (text === "") return [];
  const place = div().id(id).absolute().left(x).top(y).w(w).h(h).overflow_hidden().tooltip(text).text_color(kind === "back" ? t.dim : label !== undefined ? t.accent : t.muted);
  return [kind === "straight" ? place.flex().flex_col().justify_end().items_center().child(div().text_center().child(text)) : place.truncate().text_center().child(text)];
}

/** Herdr's own window takes the name here, so the kit's goes by this one. */
const paint = (path, color) => globalThis.window.paint_path(path, color).size_full();
