// The Issues tab of the Agents section: the open issues of the Linear team that
// the space you are in has, the newest first. A click on one opens it in Linear.
//
// issues.ts reads them, with hive's own code, as load.ts does for load.js. They
// are read when the tab opens, and again when you go to a space with another
// team, or set another one in the settings. This also keeps each space's team.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, setShared, shared, spaces } from "herdr";
import { issuesNote, teamOf, withTeam } from "./teams.js";

/** What Herdr keeps of the teams: the key of each space's, by the space's id. */
const TEAMS = "hive-teams";

const activeSpace = () => spaces().find((space) => space.active);

/**
 * How long a read of Linear gets, in ms. The script's own limits are 30 seconds for the keychain and 30 for
 * Linear, one after the other, so that it gets to say why before this stops it.
 */
export const READ_MS = 90_000;

/** The key of the team of the space with the id `id`, or null. */
export function teamFor(id) {
  return teamOf(shared(TEAMS), id);
}

/** The key of the team of the space you are in, or null. */
export function team() {
  return teamFor(activeSpace()?.id);
}

/** Has the space with the id `id` keep `key` for its team, or none with null. It is the id of the space that was asked about, whichever one is active now. */
export function setTeam(key, id) {
  if (id !== undefined) setShared(TEAMS, withTeam(shared(TEAMS), id, key));
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const ISSUES = [
  { id: "i1", identifier: "LAB-131", title: "Sort the orders by date", url: "https://linear.app/acme/issue/LAB-131", state: { name: "In Progress", type: "started", position: 1.5 } },
  { id: "i2", identifier: "LAB-130", title: "A title that is so long that it can't fit on one row of the panel, however wide that is", url: "https://linear.app/acme/issue/LAB-130", state: { name: "Todo", type: "unstarted", position: 1 } },
  { id: "i3", identifier: "LAB-1234", title: "Export orders as CSV", url: "https://linear.app/acme/issue/LAB-1234", state: { name: "Backlog", type: "backlog", position: 0 } },
];
export const SAMPLES = [
  { team: "LAB", list: ISSUES, problem: null },
  { team: "LAB", list: [], problem: null },
  { team: "LAB", list: null, problem: null },
  { team: "LAB", list: null, problem: "LINEAR_API_KEY isn't set, and hive found no key in the macOS keychain either, in an item called hive-linear." },
  { team: null, list: null, problem: null },
];

export class Issues {
  /** The key of the team that `list` and `problem` are of, and the open issues read, or null before the first. */
  of = null;
  list = null;
  problem = null;
  busy = false;

  /** What the tab shows now. Nothing of another team shows, and what was read of this one stays up while it is read again. */
  state() {
    const now = team();
    const mine = now !== null && now === this.of;
    return { team: now, list: mine ? this.list : null, problem: mine ? this.problem : null };
  }

  /** Reads the issues again, as the tab opens. */
  open(cx) {
    if (!checking() && !this.busy && team() !== null) this.read(cx);
  }

  /** Reads them when the space has a team that isn't the one they are of. It is called while drawing. */
  follow(cx) {
    if (!checking() && !this.busy && team() !== null && team() !== this.of) this.read(cx);
  }

  read(cx) {
    const key = team();
    if (this.of !== key) [this.of, this.list, this.problem] = [key, null, null];
    this.busy = true;
    cx.spawn(async (cx) => {
      let list = null;
      let problem = null;
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/issues.ts`, key], { timeout: READ_MS });
        if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
        list = JSON.parse(stdout).issues;
      } catch (error) {
        problem = error.message;
      }
      this.busy = false;
      if (team() !== key) {
        // You have gone to another space meanwhile, or changed its team. Nothing is of the team any more, so that coming back reads it again.
        [this.of, this.list, this.problem] = [null, null, null];
        return this.follow(cx);
      }
      // What was read before still shows when this read failed.
      [this.list, this.problem] = problem === null ? [list, null] : [this.list, problem];
      cx.notify();
    });
  }
}

/** The list, or why there is none. */
export function body(t, { team, list, problem }) {
  const note = issuesNote({ team, count: list === null ? null : list.length, problem });
  return v_flex().flex_1().min_h(0).w_full()
    .when(note !== null, (el) => el.child(div().flex_none().px(16).py(8).text_size(12).text_color(problem ? t.ansi1 : t.muted).child(note)))
    .child(v_flex().id("issues").flex_1().min_h(0).p(6).gap(2).overflow_y_scrollbar()
      .children((list ?? []).map((issue) => row(t, issue))));
}

function row(t, { id, identifier, title, url, state }) {
  return h_flex().id(`issue-${id}`).flex_none().w_full().min_h(36).px(10).py(4).gap(10).items_center().rounded(8).cursor_pointer().text_size(12)
    .hover((s) => s.bg(t.hover))
    .on_click((_event, cx) => cx.open_url(url))
    .child(div().flex_none().w(64).truncate().text_color(t.dim).child(identifier))
    .child(div().id(`issue-title-${id}`).flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).tooltip(title).child(title))
    .child(div().flex_none().w(84).truncate().text_color(t.muted).child(state.name));
}
