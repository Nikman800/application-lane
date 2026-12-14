// lane ship [<app>…] [--reason repair|profile|page] [--now]
//
// Gets a fix onto the applicant's pages in one command: builds the extension
// into a staging folder, holds new fills back (they wait queued, then start
// on the new build) until the running ones finish, swaps the build in and
// reloads, then refills the named applications on it, in parallel across
// sites and one at a time on each site. Backend changes still need the
// backend restarted first.
//
// The fixer used to write this as a shell loop each time (a dozen a session):
// one refilled before the reload had happened and ran on the old build; two
// were killed and restarted to take in a newer fix, so their wait began
// again; and a fix sat pushed but unbuilt for ten minutes because the
// applicant was always filling something. A second `lane ship` while one runs
// joins it: its applications go into the running ship's next round (a new
// build, if the first had already started building), and it prints its own
// results when they are in. The record of who is running and what waits is
// ship.json in the data folder.
//
// The applicant's own fills come first (2026-12-14): a ship held the queue
// while the applicant waited on five fills ("Why is this queued?"), and their
// reload to free them killed all five. Before it holds anything, a ship now
// waits, holding nothing, until no application it was not asked to refill is
// queued or being filled. --now skips that wait and holds the fills at once.
import { open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { QueueSnapshot, QueueSummaryItem } from "../src/shared/model";

// now: shipped with --now, holding the applicant's fills at once. Each request
// keeps its own: a ship that joins a running one is not run by the runner's flags.
export type ShipRequest = { id: string; apps: string[]; reason: string; at: number; pid: number; now?: boolean };
export type ShipResult = { app: string; ok: boolean; output: string };
export type ShipDone = { at: number; error?: string; results: ShipResult[] };
export type ShipState = {
  // apps: the applications of the round under way (full ids), so the
  // fixer's watch does not call them overdue while they wait their refill.
  runner?: { pid: number; since: number; phase: string; apps?: string[] };
  pending: ShipRequest[];
  done: Record<string, ShipDone>;
};
type Reply = { ok: boolean; detail?: string; error?: string };

export type ShipContext = {
  stateDir: string;
  words: string[];
  pid: number;
  snapshot: () => Promise<QueueSnapshot>;
  find: (queue: QueueSnapshot, wanted: string) => QueueSummaryItem;
  name: (app: QueueSummaryItem) => string;
  send: (action: string, applicationId?: string, data?: string) => Promise<Reply>;
  // Builds the extension into the staging folder (the running one untouched).
  build: () => Promise<void>;
  // Puts the staged build where Chrome loads it from.
  swap: () => Promise<void>;
  // Whether the extension answers for this application on the build now in
  // dist/extension.
  ready: (applicationId: string) => Promise<boolean>;
  // One repair refill on the new build (lane refill <app> --reload --json).
  refill: (applicationId: string, reason: string) => Promise<{ ok: boolean; output: string }>;
  alive: (pid: number) => boolean;
  // Whether the application has a repair record (lane refill refuses one
  // without). Checked for every named application before anything is built.
  hasRepair?: (applicationId: string) => Promise<boolean>;
  // The commit the build now in dist/extension was made from, printed after
  // the reload: a fix was called shipped before a build held it (2026-12-14).
  builtCommit?: () => Promise<string | undefined>;
  print?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

// How long a ship waits for a quiet moment before giving up. The applicant's
// own new fills wait meanwhile too, so it is kept short: a fill rarely runs
// longer.
export const QUIET_WAIT_MS = 6 * 60_000;
// How long the reloaded extension has to answer on the new build.
export const RECONNECT_MS = 120_000;
// How long a command waits for the extension to connect again, as it does a
// little after the backend restarts.
export const CONNECT_WAIT_MS = 30_000;
export const SHIP_USAGE = "lane ship [<app>…] [--reason repair|profile|page] [--now]";
// How long a ship waits, holding nothing, for the applicant's own fills to
// finish before it gives up and says so.
export const APPLICANT_WAIT_MS = 20 * 60_000;
const BUSY = ["inspecting", "preparing", "filling"];
const APPLICANT_BUSY = ["queued", ...BUSY];
const flagValues = (words: string[], flag: string) => words.flatMap((word, index) => (words[index - 1] === flag ? [word] : []));
// --reason takes a value; --now does not.
const positional = (words: string[]) => words.filter((word, index) => !word.startsWith("--") && words[index - 1] !== "--reason");
// The site whose fills share a limit, as the extension's queue counts it
// (queue.ts fillSite): an origin, or every UKG Pro board as one.
export function fillSite(url: string) {
  const { origin, hostname } = new URL(url);
  return /(^|\.)ultipro\.com$/i.test(hostname) ? "ultipro.com" : origin;
}
// Applications in groups that may refill at once: one group per site.
export function bySite(apps: { id: string; url: string }[]): string[][] {
  const groups = new Map<string, string[]>();
  for (const app of apps) {
    const site = fillSite(app.url);
    if (!groups.get(site)?.includes(app.id)) groups.set(site, [...(groups.get(site) || []), app.id]);
  }
  return [...groups.values()];
}

export function shipCommand(ctx: ShipContext) {
  const print = ctx.print || ((line: string) => console.log(line));
  const sleep = ctx.sleep || ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = ctx.now || Date.now;
  // Two ships right after a backend restart failed with "The extension is not
  // connected" while Chrome was open (2026-12-14): it connects again a few
  // seconds later. Wait for that before giving up.
  async function send(action: string, applicationId?: string, data?: string): Promise<Reply> {
    const until = now() + CONNECT_WAIT_MS;
    let said = false;
    for (;;) {
      const reply = await ctx.send(action, applicationId, data);
      if (reply.ok || !/not connected/i.test(reply.error || "") || now() >= until) return reply;
      if (!said) print("The extension is not connected yet; waiting for it to connect again.");
      said = true;
      await sleep(2000);
    }
  }
  const statePath = join(ctx.stateDir, "ship.json");
  const lockPath = join(ctx.stateDir, "ship.lock");

  // ship.json is read and written under a lock file, so a joining ship and the
  // running one never lose each other's change. A lock left by a process that
  // died is taken over after ten seconds.
  async function update<T>(change: (state: ShipState) => T): Promise<T> {
    const since = now();
    for (;;) {
      try {
        const handle = await open(lockPath, "wx");
        await handle.close();
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        if (now() - since > 10_000) {
          await rm(lockPath, { force: true });
          continue;
        }
        await sleep(50);
      }
    }
    try {
      const state: ShipState = await readFile(statePath, "utf8").then((text) => JSON.parse(text), () => ({ pending: [], done: {} }));
      state.pending ||= [];
      state.done ||= {};
      const result = change(state);
      for (const [id, done] of Object.entries(state.done)) if (now() - done.at > 60 * 60_000) delete state.done[id];
      await writeFile(`${statePath}.tmp`, JSON.stringify(state, null, 2));
      await rename(`${statePath}.tmp`, statePath);
      return result;
    } finally {
      await rm(lockPath, { force: true });
    }
  }
  const phase = (name: string) => update((state) => {
    if (state.runner?.pid === ctx.pid) state.runner.phase = name;
  });

  // Holds queued fills back until nothing fills, then locks every fill out.
  // "legacy": the loaded build predates the hold (it took the command for an
  // application's); it then waits for a quiet moment as before.
  async function quiet(): Promise<"locked" | "legacy"> {
    const started = now();
    let drained = 0;
    let said = 0;
    for (;;) {
      if (now() - drained >= 60_000) {
        const reply = await send("update-hold", undefined, "drain");
        if (!reply.ok && /No such application/.test(reply.error || "")) return "legacy";
        if (!reply.ok) throw new Error(reply.error || "The extension did not hold queued fills.");
        drained = now();
      }
      const reply = await send("update-hold", undefined, "lock");
      if (reply.ok) return "locked";
      if (!/^Not locked:/.test(reply.error || "")) throw new Error(reply.error || "The extension did not lock fills.");
      if (now() - started >= QUIET_WAIT_MS) {
        await send("update-hold", undefined, "release");
        throw new Error(`No quiet moment in ${Math.round(QUIET_WAIT_MS / 60_000)} minutes. ${reply.error}`);
      }
      if (now() - said >= 60_000) {
        print(`Waiting for a quiet moment (queued fills held back): ${reply.error!.replace(/^Not locked: /, "")}`);
        said = now();
      }
      await sleep(3000);
    }
  }
  // Waits, holding nothing, until no application but the ones this round
  // refills is queued or being filled.
  async function applicantIdle(ours: Set<string>) {
    const started = now();
    let said = 0;
    for (;;) {
      const theirs = (await ctx.snapshot()).applications.filter((app) => APPLICANT_BUSY.includes(app.status) && !ours.has(app.id));
      if (!theirs.length) return;
      const names = theirs.map(ctx.name).slice(0, 3).join(", ") + (theirs.length > 3 ? ` and ${theirs.length - 3} more` : "");
      if (now() - started >= APPLICANT_WAIT_MS)
        throw new Error(`The applicant's fills kept running for ${Math.round(APPLICANT_WAIT_MS / 60_000)} minutes (${names}). Nothing was held or swapped. Ship again when they are idle, or with --now once the applicant agrees.`);
      if (now() - said >= 60_000) {
        print(`Waiting for the applicant's fills, holding nothing: ${names}. (--now holds them instead.)`);
        said = now();
      }
      await sleep(10_000);
    }
  }
  async function legacyQuiet() {
    const started = now();
    for (;;) {
      const busy = (await ctx.snapshot()).applications.filter((app) => BUSY.includes(app.status));
      if (!busy.length) return;
      if (now() - started >= QUIET_WAIT_MS) throw new Error(`No quiet moment in ${Math.round(QUIET_WAIT_MS / 60_000)} minutes: ${busy.map(ctx.name).slice(0, 3).join(", ")} still being filled.`);
      await sleep(3000);
    }
  }
  // The reload right after the swap. It can still be refused for a report the
  // applicant opened in between: tried again while the lock lasts.
  async function reload() {
    const until = now() + 25_000;
    for (;;) {
      const reply = await send("reload");
      if (reply.ok) return;
      if (!/^Not reloaded:/.test(reply.error || "") || now() >= until)
        throw new Error(`The new build is in dist/extension, but the extension did not reload: ${reply.error}. Ship again when it can: lane ship builds and reloads.`);
      await sleep(2000);
    }
  }

  async function round(batch: ShipRequest[]) {
    const queue = await ctx.snapshot();
    const wanted = new Map<string, { id: string; url: string; reason: string }>();
    const named = new Map<string, string[]>();
    for (const request of batch) {
      const ids: string[] = [];
      for (const target of request.apps) {
        const app = ctx.find(queue, target);
        ids.push(app.id);
        if (!wanted.has(app.id)) wanted.set(app.id, { id: app.id, url: app.url, reason: request.reason });
      }
      named.set(request.id, ids);
    }
    await update((state) => {
      if (state.runner?.pid === ctx.pid) state.runner.apps = [...wanted.keys()];
    });
    await phase("building");
    print("Building into the staging folder…");
    await ctx.build();
    if (!batch.some((request) => request.now)) {
      await phase("waiting for the applicant's fills");
      await applicantIdle(new Set(wanted.keys()));
    }
    await phase("waiting for a quiet moment");
    const mode = await quiet();
    if (mode === "legacy") {
      print("The loaded build has no update hold; waiting for no fill to run, as before.");
      await legacyQuiet();
    }
    await phase("reloading");
    try {
      await ctx.swap();
      await reload();
    } catch (error) {
      // The applicant's fills must not stay held for a reload that failed.
      if (mode === "locked") await send("update-hold", undefined, "release");
      throw error;
    }
    // The reloaded extension takes a while to connect again, and until its
    // queue reaches the backend, commands for its applications go to the
    // old worker's connection and time out: the first ship's refill failed
    // with "The extension did not answer" (2026-12-08). Wait for it to
    // answer on the new build before any refill starts.
    const first = [...wanted.keys()][0];
    if (first) {
      const until = now() + RECONNECT_MS;
      while (!(await ctx.ready(first).catch(() => false))) {
        if (now() >= until) throw new Error(`The extension did not answer on the new build within ${RECONNECT_MS / 1000} s of the reload. Is Chrome open with Application Lane?`);
        await sleep(2000);
      }
    }
    const commit = await ctx.builtCommit?.().catch(() => undefined);
    print(`Reloaded on the new build${commit ? ` (commit ${commit.slice(0, 7)})` : ""}.`);
    await phase("refilling");
    const results = new Map<string, ShipResult>();
    await Promise.all(bySite([...wanted.values()]).map(async (group) => {
      for (const id of group) {
        const { reason } = wanted.get(id)!;
        const result = await ctx.refill(id, reason).catch((error: Error) => ({ ok: false, output: error.message }));
        results.set(id, { app: id, ...result });
        print(`${id.slice(0, 6)}: refill ${result.ok ? "done" : "failed"}`);
      }
    }));
    await update((state) => {
      for (const request of batch) state.done[request.id] = { at: now(), results: (named.get(request.id) || []).map((id) => results.get(id)!) };
    });
  }

  // Runs rounds while requests wait, then gives up the runner's place.
  async function run() {
    for (;;) {
      const batch = await update((state) => {
        const taken = state.pending;
        state.pending = [];
        if (!taken.length) state.runner = undefined;
        return taken;
      });
      if (!batch.length) return;
      try {
        await round(batch);
      } catch (error) {
        const message = (error as Error).message;
        print(`Ship failed: ${message}`);
        await update((state) => {
          for (const request of batch) state.done[request.id] = { at: now(), error: message, results: [] };
        });
      }
    }
  }

  return async function ship(): Promise<boolean> {
    // A flag it does not know is refused, not ignored: `lane ship --help`
    // built and reloaded the extension (2026-12-14).
    if (ctx.words.some((word) => word === "--help" || word === "-h")) {
      print(`Usage: ${SHIP_USAGE}`);
      return true;
    }
    const unknown = ctx.words.filter((word, index) => word.startsWith("-") && !["--reason", "--now"].includes(word) && ctx.words[index - 1] !== "--reason");
    if (unknown.length) throw new Error(`lane ship does not take ${unknown.join(", ")}. Usage: ${SHIP_USAGE}`);
    if (ctx.words.includes("--reason") && !flagValues(ctx.words, "--reason")[0]) throw new Error("--reason needs a value: repair, profile or page.");
    const reason = flagValues(ctx.words, "--reason")[0] || "repair";
    if (!["repair", "profile", "page"].includes(reason)) throw new Error("--reason is repair, profile or page.");
    const request: ShipRequest = { id: randomUUID(), apps: positional(ctx.words), reason, at: now(), pid: ctx.pid, ...(ctx.words.includes("--now") ? { now: true } : {}) };
    // Every name is checked before anything is built.
    const queue = await ctx.snapshot();
    const targets = request.apps.map((target) => ctx.find(queue, target));
    // A refill needs a repair (lane refill refuses one without): a chat-reported
    // defect was shipped, reloaded and only then refused (2026-12-14).
    if (ctx.hasRepair) {
      const missing: QueueSummaryItem[] = [];
      for (const app of targets) if (!(await ctx.hasRepair(app.id))) missing.push(app);
      if (missing.length)
        throw new Error(`No repair is open on ${missing.map(ctx.name).join(", ")}, so its refill would be refused. Nothing was built. Open one first: lane repair <app> --report <id>, or lane fixing <app> "<what is wrong>".`);
    }
    for (;;) {
      const role = await update((state) => {
        if (!state.pending.some((waiting) => waiting.id === request.id) && !state.done[request.id]) state.pending.push(request);
        if (state.done[request.id]) return { kind: "done" as const };
        if (state.runner && state.runner.pid !== ctx.pid && ctx.alive(state.runner.pid)) return { kind: "join" as const, runner: state.runner };
        state.runner = { pid: ctx.pid, since: now(), phase: "starting" };
        return { kind: "run" as const };
      });
      if (role.kind === "run") {
        await run();
        break;
      }
      if (role.kind === "done") break;
      print(`Joined the ship already running (pid ${role.runner.pid}, ${role.runner.phase}); these go in its next round.`);
      // Waits for its results; takes over if the running ship dies first.
      for (;;) {
        await sleep(2000);
        const state = await update((current) => ({ done: current.done[request.id], runner: current.runner }));
        if (state.done) break;
        if (!state.runner || !ctx.alive(state.runner.pid)) break;
      }
    }
    const done = await update((state) => state.done[request.id]);
    if (!done) throw new Error("The ship ended without a result for this request.");
    if (done.error) throw new Error(done.error);
    for (const result of done.results) print(`${result.app.slice(0, 6)} ${result.ok ? "ok" : "FAILED"}\n${result.output.trim()}`);
    // One line at the end, so a shortened log still shows each verdict.
    if (done.results.length) {
      const failed = done.results.filter((result) => !result.ok).length;
      print(`Ship summary: ${done.results.map((result) => `${result.app.slice(0, 6)} ${result.ok ? "ok" : "FAILED"}`).join(", ")}${failed ? ` (${failed} failed; exit status 1)` : ""}`);
    }
    if (!request.apps.length) print("Built and reloaded; no applications to refill.");
    return done.results.every((result) => result.ok);
  };
}

// The staging folder and the swap, for lane.ts.
export async function swapStaged(root: string) {
  const live = join(root, "dist", "extension");
  const staged = join(root, "dist", "extension.next");
  const old = join(root, "dist", "extension.old");
  await rm(old, { recursive: true, force: true });
  await rename(live, old).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  await rename(staged, live);
  await rm(old, { recursive: true, force: true });
}
