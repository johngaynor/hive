// Reads the parameters that a prompt declares with Warp's <slot> and <choice>
// tags, and gives the prompt with a text for each in its place: the one that it is
// given, or else its default. Reading and filling are apart, so that what fills a
// parameter can come from elsewhere.

/** Where the opening tag of a parameter is, for a text that takes its place. */
interface Place {
  name: string;
  /** The blank space before the tag on its line. */
  indent: string;
  /** What the tag's line ends in. */
  end: string;
}

/** A place for text of any kind. */
export interface Slot extends Place {
  kind: "slot";
  /** What its `<default>` holds, whole lines with their ends, or empty with none. */
  text: string;
}

/** A place for one of the texts that the prompt itself has. */
export interface Choice extends Place {
  kind: "choice";
  /** The value whose text it gives when nothing says otherwise. */
  value: string;
  /** What each `<when>` holds, whole lines with their ends, by its value. */
  arms: Map<string, string>;
}

/** A part of a prompt: text as it is written, or a parameter in the place of its lines. */
export type Piece = string | Slot | Choice;

/** What a parameter is given: a string, which is the text of a slot or names a value of a choice, or a text for either. */
export type Given = string | { text: string };

const KINDS = ["slot", "choice", "when", "default"] as const;
type Kind = (typeof KINDS)[number];

const ANY = KINDS.join("|");
/**
 * The start of a line that is meant as a tag, though what follows may be wrong:
 * a closing one, or an opening one that has nothing but its name, has a `=`
 * after a word, ends in `/>`, or doesn't end on the line. Any other, such as
 * `<default branch>`, is text.
 */
const STARTS = new RegExp(String.raw`^<\s*(?:/\s*(${ANY})(?![\w-])|(${ANY})(?![\w-])(?=\s*>|[^>]*\s[\w-]+\s*=|[^>]*/\s*>|[^>]*$))`);
const TAG = new RegExp(String.raw`<(/?)(${ANY})((?:\s+[\w-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(/?)>`, "g");
const ATTRIBUTE = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** The tag that each parameter has its texts in. */
const ARM = { slot: "default", choice: "when" } as const;

/** What an opening tag begins, up to its closing one. */
interface Node {
  /** It is null for the prompt itself. */
  kind: Kind | null;
  /** The tag as it is written. */
  tag: string;
  attributes: Map<string, string>;
  /** The lines of its opening and its closing tag, the same for `<slot/>`. */
  from: number;
  to: number;
  children: Node[];
  /** Whether its opening tag can't be read, so nothing can be said of its attributes. */
  isUnreadable: boolean;
  /** Whether its closing tag is there. */
  isClosed: boolean;
  /** Whether a problem is told of where it is. */
  isTold: boolean;
  /** Whether a tag in it is wrong, so what it lacks may only follow from that. */
  isBroken: boolean;
  /** The first line of text that is right in it. */
  text?: string;
}

/** The parts of `text` in order, and what is wrong with its declarations. With a problem, the parts are only the text as it is. */
export function readParameters(text: string): { pieces: Piece[]; problems: string[] } {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const found: { at: number; problem: string }[] = [];
  const wrong = (at: number, problem: string) => found.push({ at, problem });
  const root = treeOf(lines, wrong);
  check(root, wrong);
  if (found.length > 0) return { pieces: [text], problems: [...new Set(found.sort((a, b) => a.at - b.at).map(({ problem }) => problem))] };

  const pieces: Piece[] = [];
  let next = 0;
  const upTo = (line: number) => {
    if (line > next) pieces.push(lines.slice(next, line).join(""));
  };
  const inside = ({ from, to }: Node) => lines.slice(from + 1, to).join("");
  for (const node of root.children) {
    upTo(node.from);
    next = node.to + 1;
    const [, indent = "", end = "\n"] = /^([ \t]*).*?(\r?\n)?$/.exec(lines[node.from]!) ?? [];
    const place = { name: node.attributes.get("name")!, indent, end };
    if (node.kind === "slot") pieces.push({ kind: "slot", ...place, text: node.children.map(inside).join("") });
    else pieces.push({ kind: "choice", ...place, value: node.attributes.get("default")!, arms: new Map(node.children.map((arm) => [arm.attributes.get("value")!, inside(arm)])) });
  }
  upTo(lines.length);
  return { pieces, problems: [] };
}

/** The first line of `text` that readParameters takes for a tag, also for one that it can't read, or undefined with none. */
export function tagIn(text: string): string | undefined {
  return text.split("\n").map((line) => line.trim()).find((line) => STARTS.test(line));
}

/** What takes the place of `piece`, whole lines with their ends: its default when `given` is undefined. */
function textOf(piece: Slot | Choice, given: Given | undefined): string {
  if (piece.kind === "choice" && (given === undefined || typeof given === "string")) return piece.arms.get(given ?? piece.value)!;
  if (given === undefined) return (piece as Slot).text;
  const lines = (typeof given === "string" ? given : given.text).trimEnd().split(/\r?\n/);
  return lines.map((line) => `${line.trim() === "" ? "" : piece.indent + line}${piece.end}`).join("");
}

/** The prompt that `pieces` make, with what `given` has for each parameter, by its name, in its place, or else its default. A string for a choice must be one of its values. Around a parameter that gives nothing, a blank line on each side becomes one. */
export function filledWith(pieces: Piece[], given: ReadonlyMap<string, Given> = new Map()): string {
  let made = "";
  let isGone = false; // Whether the piece before gave nothing.
  for (const piece of pieces) {
    if (typeof piece === "string") {
      made += isGone && /(?:^|\n)[^\S\n]*\n$/.test(made) ? piece.replace(/^[^\S\n]*\n/, "") : piece;
      isGone = false;
      continue;
    }
    const text = textOf(piece, given.get(piece.name));
    isGone = text.trim() === "";
    if (!isGone) made += text;
  }
  return made;
}

type Wrong = (at: number, problem: string) => void;

function nodeOf(kind: Kind | null, tag: string, from: number): Node {
  return { kind, tag, attributes: new Map(), from, to: from, children: [], isUnreadable: false, isClosed: false, isTold: false, isBroken: false };
}

/** The tags of `lines` as a tree. It tells of each line that isn't one whole tag, and of each tag that has no other half, and goes on so that no other problem follows from that. */
function treeOf(lines: string[], wrong: Wrong): Node {
  const root = nodeOf(null, "", -1);
  const open = [root];
  const top = () => open.at(-1)!;

  /** Ends the innermost node, whose closing tag isn't there. What it took in only for that goes to the node around it. */
  const giveUp = () => {
    const node = open.pop()!;
    if (!node.isUnreadable) wrong(node.from, `its tag ${node.tag} is never closed`);
    node.isTold = true;
    const arm = node.kind === "slot" || node.kind === "choice" ? ARM[node.kind] : null;
    top().children.push(...node.children.filter(({ kind }) => kind !== arm));
    node.children = node.children.filter(({ kind }) => kind === arm);
  };
  const start = (kind: Kind, tag: string, at: number): Node => {
    const node = nodeOf(kind, tag, at);
    top().children.push(node);
    return node;
  };
  const end = (kind: Kind, tag: string, at: number) => {
    if (!open.some((node) => node.kind === kind)) {
      wrong(at, `its tag ${tag} has no opening one`);
      top().isBroken = true;
      for (const child of top().children) if ((kind === "slot" || kind === "choice") && child.kind === ARM[kind]) child.isTold = true;
      return;
    }
    while (top().kind !== kind) giveUp();
    const node = open.pop()!;
    node.to = at;
    node.isClosed = true;
  };

  lines.forEach((whole, at) => {
    const line = whole.trim();
    const [, closes, opens] = STARTS.exec(line) ?? [];
    if (closes === undefined && opens === undefined) {
      if (line !== "") top().text ??= line;
      return;
    }
    const tags = [...line.matchAll(TAG)];
    const isRead = tags[0]?.index === 0;
    if (!isRead || tags[0]![0] !== line) wrong(at, `a tag must be whole and alone on its line, which this isn't: ${line}`);
    if (!isRead) {
      if (closes !== undefined) return end(closes as Kind, line, at);
      const node = start(opens as Kind, line, at);
      node.isUnreadable = true;
      open.push(node);
      return;
    }
    // More than one is told above, and read all the same, so that the halves of the others are found.
    for (const [tag, slash, kind, attributes, closed] of tags) {
      if (slash === "/") {
        end(kind as Kind, tag, at);
        continue;
      }
      const node = start(kind as Kind, tag, at);
      for (const [, name, double, single] of attributes!.matchAll(ATTRIBUTE)) node.attributes.set(name!, double ?? single!);
      if (closed === "/") node.isClosed = true;
      else open.push(node);
    }
  });
  while (open.length > 1) giveUp();
  return root;
}

/** Tells what is wrong with the parameters in `root`, whose tags are paired. */
function check(root: Node, wrong: Wrong): void {
  const names = new Set<string>();
  for (const node of root.children) {
    if (node.kind === "slot" || node.kind === "choice") checkParameter(node, node.kind, names, wrong);
    else if (!node.isTold && !node.isUnreadable) wrong(node.from, `its tag ${node.tag} is in no <${node.kind === "when" ? "choice" : "slot"}>`);
  }
}

function checkParameter(node: Node, kind: "slot" | "choice", names: Set<string>, wrong: Wrong): void {
  const given = (of: Node, attribute: string) => {
    const value = of.attributes.get(attribute);
    if (value !== undefined && value.trim() !== "") return value;
    if (!of.isUnreadable) wrong(of.from, `its tag ${of.tag} has no ${attribute}`);
    return null;
  };
  const name = given(node, "name");
  if (name !== null && names.has(name)) wrong(node.from, `it declares ${name} twice`);
  if (name !== null) names.add(name);
  const called = name === null ? `tag ${node.tag}` : `${kind} ${name}`;
  const chosen = kind === "choice" ? given(node, "default") : null;

  const values = new Set<string>();
  let isWhole = !node.isBroken; // Whether all of its arms are known.
  let count = 0;
  for (const child of node.children) {
    if (child.kind !== ARM[kind]) {
      isWhole = false;
      if (!child.isTold && !child.isUnreadable) wrong(child.from, `its tag ${child.tag} is inside ${node.tag}, which can only have <${ARM[kind]}> in it`);
      continue;
    }
    for (const nested of child.children) {
      if (!nested.isTold && !nested.isUnreadable) wrong(nested.from, `its tag ${nested.tag} is inside ${child.tag}, which can only have text in it`);
    }
    if (kind === "slot") {
      if (++count > 1) wrong(child.from, `its ${called} has more than one <default>`);
      continue;
    }
    const value = given(child, "value");
    if (value === null) isWhole = false;
    else if (values.has(value)) wrong(child.from, `its ${called} has the value ${value} twice`);
    else values.add(value);
  }
  if (chosen !== null && isWhole && !values.has(chosen)) wrong(node.from, `its ${called} has the default ${chosen}, which is none of its values`);
  // One that isn't closed may have taken in text that is after it.
  if (node.text !== undefined && node.isClosed && !node.isBroken && !node.isUnreadable) wrong(node.from, `its ${called} has text outside its <${ARM[kind]}>: ${node.text}`);
}
