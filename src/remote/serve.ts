// Speaks MCP over HTTP for hive remote, by the part of its Streamable HTTP that a
// server with no session and no stream needs: each POST has one message, and the
// answer to a request is one JSON object. Who may ask is checked before anything
// else of a request counts. The tools only read, but for those that need the act
// token, which stop, answer or resume a card or ask the human to approve or start one,
// and each call of which is recorded. One that reads may take its time too, as the one
// that asks AWS does, and others are answered meanwhile.

import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { inspect } from "node:util";
import { hiveVersion } from "../card/overview.ts";
import { HOST } from "../runner/reach.ts";
import { hasToken } from "../runner/serving.ts";
import { runIn } from "../card/stop-way.ts";
import type { Acting } from "./acting.ts";
import { DoneAnyway, actOf } from "./acts.ts";
import type { Act } from "./acts.ts";
import { MINUTES } from "./approvals.ts";
import { approveCard } from "./approve.ts";
import { MOST_DAYS, getAwsBill } from "./bill.ts";
import { getCard } from "./card.ts";
import { listCards } from "./cards.ts";
import { getFleet } from "./fleet.ts";
import { answerCard, resumeCard } from "./go-on.ts";
import { getCardHandoffs } from "./handoffs.ts";
import { getCardLog } from "./log.ts";
import { getRentUsage } from "./rent.ts";
import { listRoutines } from "./routines.ts";
import { listTestRuns } from "./runs.ts";
import { listServices } from "./services.ts";
import { listSpaces } from "./spaces.ts";
import { askStart } from "./start.ts";
import { stopCard } from "./stop.ts";
import { ToolFailed, hiding, ownTokens, shown } from "./texts.ts";

/** The path that it answers at. */
export const MCP_PATH = "/mcp";

/** The versions of the protocol that it speaks, the newest last. */
const VERSIONS = ["2025-06-18", "2025-11-25"];

/** How large a message can be, in bytes. */
const LARGEST = 1024 * 1024;

/** What a client is told of a tool. */
interface Definition {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, object>; required?: string[]; additionalProperties: false };
  annotations: { readOnlyHint: boolean };
}

/** A tool: its definition, what it does, to follow "couldn't" in a text that says that it couldn't, and what gives that by its arguments. One that acts on a card, or asks the human to, needs the act token, and each call of it is recorded. It may also answer with a text alone. */
type Tool = { definition: Definition; does: string } & ({ needs?: undefined; call: (given: Record<string, unknown>) => object | Promise<object> } | { needs: "act"; call: (given: Record<string, unknown>, on: Acting & Pick<Act, "asks">) => Promise<object | string> | string });

/** What a client is told of the argument that names a card. */
const CARD = { type: "string", description: "The card's issue, such as LAB-123 or #12, or the name of its worktree, as list_cards gives it." };

/** What a client is told of the argument that says how the card stood. */
const STANDS = { type: "string", description: "What get_card gave as stands of the card, which tells whether it still stands as it did then." };

/** The most characters of a text that answer_card takes. */
const MOST_TEXT = 4000;

/** The most lines of a card's log that are given. */
const MOST_LINES = 100;

/** The most hand-offs of a card that are given. */
const MOST_HANDOFFS = 20;

const TOOLS: Tool[] = [
  {
    definition: {
      name: "list_spaces",
      description:
        "Lists every hive space with its repos. Use it to say which spaces there are, and why one can't be used. why is null where hive finds nothing wrong with the space or the repo itself. A space's why holds for each of its repos that has no factory of its own, also where the repo's why is null. No card starts in a repo that is in more than one space, which why doesn't say.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
    },
    does: "list the spaces",
    call: listSpaces,
  },
  {
    definition: {
      name: "list_cards",
      description:
        "Lists the cards of every hive space, or of the one named in space, those that need the human first. Use it to say what is stuck, what asks something and what runs. A card's status is Stuck, No PR, Approve?, Asking, See PR, Working, On PR or Finished: the first five need the human. Its line says how it stands. unread has each space, repo or card that couldn't be read, with why, so cards may be missing there.",
      inputSchema: {
        type: "object",
        properties: { space: { type: "string", description: "The name of one space, as list_spaces gives it. Without it, the cards of every space are listed." } },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    does: "list the cards",
    call: ({ space }) => listCards(space),
  },
  {
    definition: {
      name: "get_card",
      description:
        "Gives how one hive card stands, with all that it asks the human or why it is stuck. Use it once you know which card is meant, such as from list_cards. It has what list_cards gives of the card, and: step, the step that it stands on; asks, all that it asks when its status is Asking or Approve?; stuck, why it is stuck, when its status is Stuck or No PR, and when it is Stuck at a step that didn't crash, also what its last step said; cost, what it has cost so far in US dollars; issueLink; and pullLink, which is there only while the card waits on its pull request and hive watches the repo, so a card with none can still have a pull request. It has pull, what hive's watch last said of the card, with state, which is none, open, closed or merged as its pull request was then, or null when GitHub couldn't be asked; says, what the watch said; needs_you, whether the card waited for the human then; and seen, when the watch looked, in UTC. pull is null when no watch has looked at the card, or when its run has another number of hand-offs now than then. It can be from before the card was answered or resumed, so go by status for how the card stands now. It has waits_for_you, which is there while an approval that approve_card asked for waits for the human, with lapses, when that ends, in UTC. It also has stands, a short text that is another one once the card has moved on, for a tool that acts on the card. Each of the others is null when there is none, or when hive can't read what tells it. When several cards have the same issue, the name of its worktree can tell them apart, unless that is the same too.",
      inputSchema: {
        type: "object",
        properties: { card: CARD },
        required: ["card"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    does: "read the card",
    call: ({ card }) => getCard(cardNamed("get_card", card)),
  },
  {
    definition: {
      name: "get_card_log",
      description:
        "Gives the last lines of the log of one hive card's current run, the oldest of them first. Use it to say what the card did last, such as which steps ran and which tests failed. There is a line as each thing starts, and mostly one as it ends. Each has: time, in UTC; step, the step's name, with /tests after it when the line is about the tests that the step ran, /score when it is about a judge that grades the step or the whole card, and /taken when the human took the step over; and event. A step that started is done, needs-human, failed, crashed or killed as it ends. Tests are passed or failed, a judge scored, crashed or was killed, and what the human took over ended or was killed. What only started may still run, or it ended with no line of that, as when it was stopped, when the tests couldn't be run, or when hive ended with no chance to say so: the log doesn't tell which. A line also has these where the log has them: next, the step that the card goes to once this one is done, or end after its last; seconds, how long it took, which for tests counts their wait in line for a machine too; cost, in US dollars; tests, how many ran; failedTests, the names of those that failed; why, the first sentence of why it crashed; and a judge's label and score, from 0 to 1. A card that has done nothing yet has no lines.",
      inputSchema: {
        type: "object",
        properties: { card: CARD, lines: { type: "integer", minimum: 1, maximum: MOST_LINES, description: `How many lines to give, from 1 to ${MOST_LINES}. Without it, 20.` } },
        required: ["card"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    does: "read the card's log",
    call: ({ card, lines }) => getCardLog(cardNamed("get_card_log", card), countOf("get_card_log", "lines", lines, MOST_LINES)),
  },
  {
    definition: {
      name: "get_card_handoffs",
      description:
        "Gives the last hand-offs of one hive card's current run, the oldest of them first. Use it to say what an earlier step of the card said, such as its plan or its review, or what the human answered before. There is one for each time that a step ended by itself, and for a step that an older hive skipped, whose text says so. Each has: step, the step's name; text, what the step handed on, asked or failed with; next, the step that it sent the card to, or end after the last one, and null when the step wasn't done; asked_you, whether the step stopped to ask the human; answers, what the human answered to that, or said at a gate after the step or while the card's breakdown into sub-issues wasn't finished, in turn; and note, what hive's watch sent the card back for after it, such as a failed check or the human's review, or null. An answer or a note may have sent the card elsewhere than next says. of is how many hand-offs the run has in all. A card whose first step hasn't ended yet has none.",
      inputSchema: {
        type: "object",
        properties: { card: CARD, last: { type: "integer", minimum: 1, maximum: MOST_HANDOFFS, description: `How many hand-offs to give, from 1 to ${MOST_HANDOFFS}. Without it, 5.` } },
        required: ["card"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    does: "read the card's hand-offs",
    call: ({ card, last }) => getCardHandoffs(cardNamed("get_card_handoffs", card), countOf("get_card_handoffs", "last", last, MOST_HANDOFFS)),
  },
  {
    definition: {
      name: "get_fleet",
      description:
        "Gives the machines that run the tests of hive's cards, the level at which hive rents more of them at AWS, and what it last did to rent and give back. Use it to say why tests wait, which machines are on, or why none was rented. It asks AWS nothing, so it has what hive itself knows. dispatcher_runs is whether hive's dispatcher, which gives the tests to the machines, runs: when it doesn't, machines is empty, which doesn't say that none is rented. Each of machines has: name, where this Mac is the dispatcher's own computer; rented, whether it has a price; price, in US dollars for an hour, or null; tier, where a run of the tests goes to a free machine of the lowest tier; state; why; and run, the number of the run that it has, or null. state is busy when it runs tests; free when it has none; off when it is switched off, so that it gets no more runs, which the human does, and hive itself to give a rented one back; held when it gets none since runs failed on it before any test started; and lost when the dispatcher doesn't hear from it or can't use it. why is the first sentence of why it is held or lost, and otherwise null. level is the one that holds now: low, moderate, aggressive or max, by which hive rents, or off, at which it rents none by itself. level_until is when that level ends, in UTC, or null when it has no end. refused is the first sentence of what went wrong when hive tried to rent a machine, or when it asked AWS which ones are rented, while the dispatcher still gives that, and otherwise null. hive also asks AWS that when it has none to rent, so go by the text for which of the two it was. When AWS gave no clear answer to a launch, the machine may be there all the same. refused never says that hive can't read the figures that the human set for the levels, without which it may rent none. did has the newest 20 lines of what the dispatcher did, the oldest first: time, in UTC; did, which is rented, gave-back or refused; machines, the names of those that it is about; and why. A rented machine's name in machines may have a user before it, as ubuntu@rent-15 for the rent-15 of did.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
    },
    does: "read the machines",
    call: getFleet,
  },
  {
    definition: {
      name: "list_routines",
      description:
        "Lists the routines of every hive space, or of the one named in space, those that run first and then the last 10 of each repo that ended, the newest first. A routine is a task that hive has an agent do on a repo and that ends in a report. Use it to say which routines run, what the last ones reported and which card each made. Each has: space and repo; routine, its name; started and ended, in UTC; how, which is running, reported, stopped, killed or failed; report, what it reported; and card, the issue that its card was made or was added to, such as LAB-123. One that is reported left a report, also when its agent gave none and the report only says why. One that was stopped, was killed or failed left none. ended is null while it runs, and when it was killed with no chance to note when. started is null when that wasn't noted. report is null while it runs, when it left none, and when the report was deleted or can't be read. card is null when there is no such issue. unread has each space or repo that couldn't be read, or only in part, with why, so routines or reports may be missing there. It starts and stops no routine.",
      inputSchema: {
        type: "object",
        properties: { space: { type: "string", description: "The name of one space, as list_spaces gives it. Without it, the routines of every space are listed." } },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    does: "list the routines",
    call: ({ space }) => listRoutines(space),
  },
  {
    definition: {
      name: "list_services",
      description:
        "Says which of hive's services run on its computer, and since when: dispatcher, which hands out the runs of the tests; notifier, which tells the human things in Telegram; remote, which is hive remote itself, and gives this answer; and watches, with a line for each repo of each hive space. Use it to say whether hive is up, and when a card in Todo doesn't start, which is mostly since no watch runs for its repo. runs says whether the service runs, and since is when it started, or last started again by itself with new code of hive, in UTC, or null when it doesn't run. The notifier's paired says whether a Telegram chat is paired with hive. A repo that is in two spaces has a line in each. unread has each space or repo that couldn't be read, with why: it has no line in watches, so whether a watch runs there isn't known. It starts and stops nothing.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
    },
    does: "list the services",
    call: listServices,
  },
  {
    definition: {
      name: "list_test_runs",
      description:
        "Lists the runs of the tests that hive's dispatcher has waiting or running, those that run first. Use it to say which tests run now, on which machine and since when, and which still wait for one. dispatcher_runs says whether the dispatcher runs: while it doesn't, runs has what it left. None of those that wait starts then. One on hive's own computer stopped with the dispatcher, though its status is still running. It starts from the beginning once a dispatcher runs again, if what handed it in still waits for it. One on another machine may go on there, or may have ended since. So while dispatcher_runs is false, don't say that a run with the status running still runs, unless you know that its machine isn't hive's own computer, and then only that it may. Each run has: id, its number; checkout, the name of the folder that it was handed in from, which for a card is the name of its worktree, as list_cards gives it; areas, the areas of the tests that it is of, where none stands for all the tests, but in both cases without any area that the repo pins to one machine and that is a run of its own; shard, such as 2/4 for the second of four parts that the tests were split into, each of which is a run of its own, or null; status, which is running or waiting; machine, the machine that has it, where hive's own computer has the name that the human gave it, or this Mac with none, and the answer doesn't say which name that is, while get_fleet always calls it this Mac; and started, since when that has it, in UTC. machine and started are null for a run that waits. The runs that wait are in the order of their numbers, which isn't always the order in which they will start. It has no run that has ended, and doesn't say how far a run is. It changes and cancels nothing.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
    },
    does: "list the test runs",
    call: listTestRuns,
  },
  {
    definition: {
      name: "get_rent_usage",
      description:
        "Gives what the rented machines cost, by hive's own figures, and how much of that was for time with no run. Use it to say what renting costs, and how much of it is idle. The figures are hive's own, from the hours that each machine was up and its price, and not what AWS bills. A machine that is still up is in up_now and spent, but not yet in periods. Its time counts there once it has left, or once its price has changed, for the time before that. periods has today, 7_days and 30_days, each with up_hours, for how many hours the machines were up, run_hours, how many of those had a run, cost, and idle_cost, how much of that was for the time with no run. It is null when nothing was counted in the last 30 days. levels has the same figures for the last 30 days for each level that hive rented at, the one with the most idle cost first. before has the time in the last 30 days from before hive kept the runs, which periods and levels leave out: in how many stretches it was, and its cost. up_now has each machine with a price: its name, its price for an hour, since when it is up, in UTC, or null when it isn't connected, and its cost so far since it connected, which is 0 once it has been gone for 5 minutes. spent has what all rented machines cost today and in the last 7 days. All costs are in US dollars. A day begins at midnight by the local time of hive's computer, and today counts as one of the 7 or 30 days.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
    },
    does: "read what the rented machines cost",
    call: getRentUsage,
  },
  {
    definition: {
      name: "get_aws_bill",
      description:
        "Gives what AWS billed on each of the last days that have ended, by AWS's days in UTC, the oldest first, in US dollars. Use it to say what AWS really cost, how much of that was EC2, and how much was for the machines that hive rented, without their disks. Each of days has: day; account, what the whole account cost; ec2, what EC2 cost, with its disks and data transfer; rented, what the machines that hive rented cost without their disks, which don't have the tag hive-rent that AWS counts them by, and so are only in ec2 and account; and estimated, whether AWS may still change the day's figures. rented is null while that tag isn't active at AWS as a cost allocation tag, which tag_active says. Once it is, rented counts only from the day that the tag was made active. sums has the same three costs over all of these days, and services the 10 services that cost the most in them, the dearest first. AWS is asked at most once in 3 hours, and asked is when it was, in UTC: until then, each answer is from what it gave then. An answer that isn't kept costs up to 3 cents at AWS, or a cent more for each further page of a long bill. Nothing is kept of a call that fails, so each further call then asks AWS again, and may cost as much. It changes nothing at AWS.",
      inputSchema: {
        type: "object",
        properties: { days: { type: "integer", minimum: 1, maximum: MOST_DAYS, description: `How many days to give, from 1 to ${MOST_DAYS}. Without it, 7.` } },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    does: "read the bill at AWS",
    call: ({ days }) => getAwsBill(countOf("get_aws_bill", "days", days, MOST_DAYS)),
  },
  {
    definition: {
      name: "stop_card",
      description:
        "Stops one hive card that is working, as hive stop does. Use it only when the human asks to stop that card. Call get_card first, and give the stands that it gave. The card is stopped only while it still works where it was then. Otherwise nothing changes, and the answer says why and how the card stands now. A stopped card stays stopped until the human goes on with it, or an app does with answer_card or resume_card. Gives the card as get_card does.",
      inputSchema: {
        type: "object",
        properties: { card: CARD, stands: STANDS },
        required: ["card", "stands"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false },
    },
    does: "stop the card",
    needs: "act",
    call: ({ card, stands }, on) => stopCard(cardNamed("stop_card", card), standsGiven("stop_card", stands), on),
  },
  {
    definition: {
      name: "answer_card",
      description:
        "Answers what one hive card asks, or tells a card that is stuck what to do differently, as hive answer does, and has it go on. Use it only when the human asked for that answer, or left it to you. It is for a card whose status is Asking or Stuck. It approves no gate, whatever the text is: a card whose status is Approve? is the human's to answer, whom approve_card asks. Call get_card first, and give the stands that it gave. The card gets the text only while it still stands as it did then. Otherwise nothing changes, and the answer says why and how the card stands now. Once it is under way, the card runs on by itself. Gives the card as get_card does.",
      inputSchema: {
        type: "object",
        properties: {
          card: CARD,
          stands: STANDS,
          text: { type: "string", minLength: 1, maxLength: MOST_TEXT, description: `The answer, or what to do differently, of 1 to ${MOST_TEXT.toLocaleString("en-US")} characters. The card's agent gets it as the human's own words.` },
        },
        required: ["card", "stands", "text"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false },
    },
    does: "answer the card",
    needs: "act",
    call: ({ card, stands, text }, on) => answerCard(cardNamed("answer_card", card), standsGiven("answer_card", stands), textGiven(text), on),
  },
  {
    definition: {
      name: "resume_card",
      description:
        "Has one hive card that is stuck go on from where it stopped, as it was, as hive resume does. Use it only when the human asked for that, or left it to you. To tell the card what to do differently, use answer_card. It approves no gate, and answers no question. Call get_card first, and give the stands that it gave. The card goes on only while it is still stuck where it was then. Otherwise nothing changes, and the answer says why and how the card stands now. Once it is under way, the card runs on by itself. Gives the card as get_card does.",
      inputSchema: { type: "object", properties: { card: CARD, stands: STANDS }, required: ["card", "stands"], additionalProperties: false },
      annotations: { readOnlyHint: false },
    },
    does: "resume the card",
    needs: "act",
    call: ({ card, stands }, on) => resumeCard(cardNamed("resume_card", card), standsGiven("resume_card", stands), on),
  },
  {
    definition: {
      name: "approve_card",
      description:
        `Asks the human to approve one hive card that waits at a gate, whose status is Approve?. It approves nothing itself: the human confirms or refuses in Telegram, within ${MINUTES} minutes. Use it only when the human asks to approve that card. Call get_card first, and give the stands that it gave. Otherwise nothing is asked, and the answer says why. To see what came of it, call get_card again: waits_for_you is null once nothing waits any more.`,
      inputSchema: { type: "object", properties: { card: CARD, stands: STANDS }, required: ["card", "stands"], additionalProperties: false },
      annotations: { readOnlyHint: false },
    },
    does: "ask to approve the card",
    needs: "act",
    call: ({ card, stands }, on) => approveCard(cardNamed("approve_card", card), standsGiven("approve_card", stands), on),
  },
  {
    definition: {
      name: "start_card",
      description:
        `Asks the human to start a hive card for an issue that is there already, as hive run does. It starts nothing itself: the human confirms or refuses in Telegram, within ${MINUTES} minutes. Use it only when the human asks to start that issue. It takes no text of a card, so make the issue in its tracker first when there is none. In a space with several repos, the issue's label Repo/<name> says which one it is for. When hive sees already that the card can't start, nothing is asked, and the answer says why. The start may still fail once it is confirmed, and then only the human is told why. To see what came of it, call list_cards: the card is there once it has started.`,
      inputSchema: {
        type: "object",
        properties: {
          issue: { type: "string", description: "The issue's name, such as LAB-123 or #12." },
          space: { type: "string", description: "The name of the space to start it in, as list_spaces gives it." },
        },
        required: ["issue", "space"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false },
    },
    does: "ask to start the card",
    needs: "act",
    call: ({ issue, space }, on) => askStart(issue, space, on),
  },
];

/** The codes of JSON-RPC's errors. */
const [NOT_JSON, NO_REQUEST, NO_METHOD, BAD_PARAMS] = [-32700, -32600, -32601, -32602];

/** What a request is answered with: a status, and a JSON object when there is one. `acted` is set when it is of a tool that acts, whose answer is to be sent before the server ends. */
interface Answer {
  status: number;
  body?: object;
  acted?: boolean;
}

/** Who asks, and what the tools are given to answer that: whether they may act, what is told what an answer can't say, and what runs hive's command in a card's worktree. */
interface Asking {
  mayAct: boolean;
  says: (text: string) => void;
  run: Acting["run"];
}

const failed = (status: number, id: string | number | null, code: number, message: string): Answer => ({ status, body: { jsonrpc: "2.0", id, error: { code, message } } });

/** Something of each of the two tokens: that for the tools that only read, and that for those and the ones that act. */
export interface Tokens {
  read: string;
  act: string;
}

/** The server that answers whoever has one of `tokens`, and what ends it, once each tool that acts has ended and its answer was sent. `says` is told what an answer can't say, and `run` runs hive's command in a card's worktree. */
export function serve(tokens: Tokens, says: (text: string) => void, run: Acting["run"] = runIn): { server: Server; end: () => Promise<void> } {
  const underWay = new Set<Promise<void>>();
  let isEnding = false;
  const handle = async (request: IncomingMessage, to: ServerResponse) => {
    const { headers, method } = request;
    if (headers.origin !== undefined) return give(to, { status: 403 }); // Only a browser's page sends it, and none is to reach this.
    const mayAct = !hasToken(request, tokens.read); // Also when both are the same, since an app with the first token is only to read.
    if (mayAct && !hasToken(request, tokens.act)) return give(to, { status: 401 }, { "www-authenticate": "Bearer" });
    if (URL.parse(request.url!, `http://${HOST}`)?.pathname !== MCP_PATH) return give(to, { status: 404 });
    if (method !== "POST") return give(to, { status: 405 }, { allow: "POST" });
    const version = headers["mcp-protocol-version"];
    if (version !== undefined && !VERSIONS.includes(String(version))) return give(to, failed(400, null, NO_REQUEST, `MCP-Protocol-Version is to be ${VERSIONS.join(" or ")}.`));
    const text = await bodyOf(request);
    if (isEnding) return void to.destroy(); // As its connection would be, so that nothing more begins.
    if (text === null) return give(to, { status: 413 });
    const answering = answerTo(text, { mayAct, says, run }).then(async (answer) => {
      give(to, answer);
      if (answer.acted === true) await sent(to);
    });
    underWay.add(answering);
    try {
      await answering;
    } finally {
      underWay.delete(answering);
    }
  };
  const server = createServer((request, to) => {
    to.on("error", () => {}); // Whoever asked has gone.
    handle(request, to).catch((error: unknown) => {
      if (request.complete) throw error;
      to.destroy(); // The connection broke partway.
    });
  });
  const end = async () => {
    isEnding = true;
    server.close();
    await Promise.allSettled(underWay);
    server.closeAllConnections(); // A client may keep one open for its next question.
  };
  return { server, end };
}

/** Waits until the answer was sent, or whoever asked has gone. */
async function sent(to: ServerResponse): Promise<void> {
  if (to.writableFinished || to.destroyed) return;
  await new Promise<void>((resolve) => to.once("finish", resolve).once("close", resolve));
}

function give(to: ServerResponse, { status, body }: Answer, headers: Record<string, string> = {}): void {
  if (body === undefined) to.writeHead(status, headers).end();
  else to.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
}

/** What the request sends, or null when that is larger than LARGEST. It is read to its end all the same, or the client may never see the answer. */
async function bodyOf(request: IncomingMessage): Promise<string | null> {
  let [chunks, size]: [Buffer[], number] = [[], 0];
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= LARGEST) chunks.push(chunk);
    else chunks = [];
  }
  return size > LARGEST ? null : Buffer.concat(chunks).toString("utf8");
}

/** The answer to a message, as its text. */
async function answerTo(text: string, by: Asking): Promise<Answer> {
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    return failed(400, null, NOT_JSON, "The body isn't JSON.");
  }
  const { jsonrpc, id, method, params } = (Array.isArray(message) ? {} : Object(message)) as Record<string, unknown>;
  const known = typeof id === "string" || typeof id === "number" ? id : null;
  if (jsonrpc !== "2.0" || typeof method !== "string" || (id !== undefined && known === null)) return failed(400, known, NO_REQUEST, "The body is to be one request or notification of JSON-RPC 2.0.");
  if (known === null) return { status: 202 }; // A notification, of which none changes anything here.
  const gives = (result: object): Answer => ({ status: 200, body: { jsonrpc: "2.0", id: known, result } });
  const given = Object(params) as Record<string, unknown>;
  if (method === "initialize") {
    const asked = VERSIONS.find((version) => version === given.protocolVersion);
    return gives({ protocolVersion: asked ?? VERSIONS.at(-1), capabilities: { tools: {} }, serverInfo: { name: "hive", version: hiveVersion() } });
  }
  if (method === "ping") return gives({});
  const its = TOOLS.filter(({ needs }) => needs === undefined || by.mayAct).map(({ definition }) => definition);
  if (method === "tools/list") return gives({ tools: its });
  if (method !== "tools/call") return failed(200, known, NO_METHOD, "hive remote has no such method.");
  const tool = TOOLS.find(({ definition }) => definition.name === given.name);
  if (tool === undefined) return failed(200, known, BAD_PARAMS, `hive remote has no such tool. Its tools are ${listed(its.map(({ name }) => name))}.`);
  return { ...gives(await called(tool, given.arguments, by)), acted: tool.needs === "act" };
}

/** The names, of which there is at least one, as in "a, b and c". */
function listed(names: string[]): string {
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The result of a call of the tool with those arguments, which is recorded when the tool acts, also when it is refused. */
async function called(tool: Tool, given: unknown, { mayAct, says, run }: Asking): Promise<object> {
  let act: Act | undefined;
  try {
    let found: object | string;
    if (tool.needs === undefined) found = await tool.call(argumentsOf(tool, given));
    else {
      const { name } = tool.definition;
      act = actOf(name, given, says);
      if (!mayAct) throw new ToolFailed(`${name} needs the act token.`);
      found = await tool.call(argumentsOf(tool, given), { of: act.of, asks: act.asks, says, run });
    }
    act?.ends(null);
    if (typeof found === "string") return { content: [{ type: "text", text: found }] };
    return { content: [{ type: "text", text: JSON.stringify(found) }], structuredContent: found };
  } catch (error) {
    if (!(error instanceof ToolFailed)) says(`hive remote couldn't ${tool.does}: ${inspect(error)}`);
    const why = error instanceof ToolFailed ? error.message : `hive couldn't ${tool.does}. What hive remote prints says why.`;
    act?.ends(error instanceof DoneAnyway ? null : why);
    return { content: [{ type: "text", text: why }], isError: true };
  }
}

/** The arguments of a call, by name. Throws a ToolFailed when there is any that the tool doesn't take. What they hold is for the tool to judge. */
function argumentsOf({ definition: { name, inputSchema } }: Tool, given: unknown): Record<string, unknown> {
  if (given === undefined) return {};
  const taken = Object.keys(inputSchema.properties);
  const takes = `${name} takes ${taken.length === 0 ? "no arguments" : `only ${listed(taken)}`}, and was given`;
  if (typeof given !== "object" || given === null || Array.isArray(given)) throw new ToolFailed(`${takes} some that are no JSON object.`);
  const others = Object.keys(given).filter((one) => !taken.includes(one));
  if (others.length > 0) throw new ToolFailed(shown(`${takes} ${others.join(", ")}.`, hiding(ownTokens(), [])));
  return given as Record<string, unknown>;
}

/** The card that `tool` is given. Throws a ToolFailed when that is no text. */
function cardNamed(tool: string, card: unknown): string {
  if (typeof card !== "string") throw new ToolFailed(`${tool} needs card as text: an issue such as LAB-123 or #12, or the name of a card's worktree.`);
  return card;
}

/** How the card stood that `tool` is given. Throws a ToolFailed when that is no text. */
function standsGiven(tool: string, stands: unknown): string {
  if (typeof stands !== "string") throw new ToolFailed(`${tool} needs stands as text: what get_card gave as stands of the card.`);
  return stands;
}

/** The text that answer_card is given, as it is. Throws a ToolFailed when it is none, has more than MOST_TEXT characters, or has only spaces, which hive answer doesn't take either. */
function textGiven(text: unknown): string {
  const needs = `answer_card needs text of 1 to ${MOST_TEXT.toLocaleString("en-US")} characters`;
  if (typeof text !== "string") throw new ToolFailed(`${needs}.`);
  if (text.trim() === "") throw new ToolFailed(`${needs}, and was given an empty one.`);
  const { length } = [...text]; // Whole ones, as cut of texts.ts counts them.
  if (length > MOST_TEXT) throw new ToolFailed(`${needs}, and was given one of ${length.toLocaleString("en-US")}.`);
  return text;
}

/** How many `tool` is asked for in its argument `name`, or undefined when it isn't said. Throws a ToolFailed when that is no whole number from 1 to `most`. */
function countOf(tool: string, name: string, count: unknown, most: number): number | undefined {
  if (count === undefined) return undefined;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > most) throw new ToolFailed(`${tool} needs ${name} as a whole number from 1 to ${most}.`);
  return count;
}
