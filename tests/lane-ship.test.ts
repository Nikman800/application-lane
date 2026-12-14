import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DRAIN_MS, LOCK_MS, holdsFills, nextHold } from "../src/shared/reload-gate";
import { APPLICANT_WAIT_MS, QUIET_WAIT_MS, bySite, shipCommand, type ShipContext, type ShipState } from "../scripts/lane-ship";
import type { QueueSnapshot, QueueSummaryItem } from "../src/shared/model";

const T = 1_000_000;

test("the drain holds new fills while others run; the lock keeps them held through the reload; both run out", () => {
  const drained = nextHold(undefined, "drain", T, { busy: ["Acme"] });
  assert.equal(drained.refused, undefined);
  assert.equal(holdsFills(drained.hold, T + 1), true);
  assert.equal(holdsFills(drained.hold, T + DRAIN_MS + 1), false);
  // A lock taken late in the drain keeps fills held past the drain's end.
  const lateLock = T + DRAIN_MS - 10;
  const locked = nextHold(drained.hold, "lock", lateLock, { busy: [] });
  assert.equal(holdsFills(locked.hold, T + DRAIN_MS + 1), true);
  assert.equal(holdsFills(locked.hold, lateLock + LOCK_MS + 1), false);
  assert.equal(nextHold(locked.hold, "release", T + 7, { busy: [] }).hold, undefined);
  assert.equal(holdsFills(undefined, T), false);
});

test("the lock is refused while anything fills or a report is open, and the hold is kept", () => {
  const drained = nextHold(undefined, "drain", T, { busy: [] }).hold;
  const busy = nextHold(drained, "lock", T, { busy: ["Acme", "Contoso"] });
  assert.match(busy.refused!, /^Not locked: Acme, Contoso are being filled/);
  assert.deepEqual(busy.hold, drained);
  const report = nextHold(drained, "lock", T, { busy: [], reportBeat: T - 1000 });
  assert.match(report.refused!, /^Not locked: the applicant is writing a report/);
});

test("refills are grouped one group per site, with every UKG Pro board as one site", () => {
  assert.deepEqual(bySite([
    { id: "a", url: "https://acme.wd5.myworkdayjobs.com/x" },
    { id: "b", url: "https://jobs.lever.co/contoso/1" },
    { id: "c", url: "https://acme.wd5.myworkdayjobs.com/y" },
    { id: "d", url: "https://recruiting.ultipro.com/A" },
    { id: "e", url: "https://recruiting2.ultipro.com/B" },
  ]), [["a", "c"], ["b"], ["d", "e"]]);
});

const app = (id: string, url: string, status = "awaiting-user") => ({ id, url, status, company: id, title: "Engineer" }) as unknown as QueueSummaryItem;

async function harness(options: {
  replies?: Record<string, (string | { ok: boolean; detail?: string; error?: string })[]>;
  apps?: QueueSummaryItem[];
  busySnapshots?: number;
  alive?: (pid: number) => boolean;
  words?: string[];
  pid?: number;
  stateDir?: string;
  onSleep?: (clock: number) => Promise<void> | void;
  notReady?: number;
}) {
  let notReady = options.notReady || 0;
  const buildApps: string[] = [];
  const stateDir = options.stateDir || await mkdtemp(join(tmpdir(), "lane-ship-"));
  let clock = T;
  const events: string[] = [];
  const lines: string[] = [];
  const replies = options.replies || {};
  let busySnapshots = options.busySnapshots || 0;
  const apps = options.apps || [];
  const running = new Set<string>();
  let overlap = 0;
  const ctx: ShipContext = {
    stateDir,
    words: options.words || [],
    pid: options.pid || 4242,
    snapshot: async () => ({
      applications: busySnapshots-- > 0 ? [...apps, app("busy", "https://x.example/", "filling")] : apps,
    }) as unknown as QueueSnapshot,
    find: (queue, wanted) => {
      const found = queue.applications.find((candidate) => candidate.id.startsWith(wanted));
      if (!found) throw new Error(`No application matches "${wanted}".`);
      return found;
    },
    name: (item) => item.company || item.id,
    send: async (action, _id, data) => {
      const key = data ? `${action}:${data}` : action;
      events.push(key);
      const queue = replies[key];
      const next = queue?.length ? queue.shift()! : { ok: true };
      return typeof next === "string" ? { ok: false, error: next } : next;
    },
    build: async () => {
      events.push("build");
      const during = JSON.parse(await readFile(join(stateDir, "ship.json"), "utf8")) as ShipState;
      buildApps.push(...(during.runner?.apps || []));
    },
    swap: async () => { events.push("swap"); },
    ready: async () => {
      events.push("ready?");
      return notReady-- <= 0;
    },
    refill: async (id) => {
      events.push(`refill:${id}`);
      running.add(id);
      overlap = Math.max(overlap, running.size);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running.delete(id);
      return { ok: id !== "bad", output: `${id} verdict` };
    },
    alive: options.alive || (() => false),
    print: (line) => lines.push(line),
    sleep: async (ms) => {
      clock += ms;
      await options.onSleep?.(clock);
    },
    now: () => clock,
  };
  return { ctx, events, lines, stateDir, overlap: () => overlap, buildApps };
}

test("a ship builds, waits for a quiet moment with queued fills held, swaps under the lock, reloads, then refills", async () => {
  const h = await harness({
    apps: [app("aaa111", "https://acme.wd5.myworkdayjobs.com/1"), app("bbb222", "https://jobs.lever.co/contoso/2"), app("ccc333", "https://acme.wd5.myworkdayjobs.com/3")],
    replies: { "update-hold:lock": ["Not locked: Acme is being filled.", "Not locked: Acme is being filled."] },
    words: ["aaa111", "bbb222", "ccc333"],
  });
  assert.equal(await shipCommand(h.ctx)(), true);
  const refills = h.events.filter((event) => event.startsWith("refill:"));
  assert.deepEqual(h.events.slice(0, 7), ["build", "update-hold:drain", "update-hold:lock", "update-hold:lock", "update-hold:lock", "swap", "reload"]);
  assert.deepEqual(new Set(refills), new Set(["refill:aaa111", "refill:bbb222", "refill:ccc333"]));
  // The round's applications are on record while it runs (the fixer's watch
  // reads them).
  assert.deepEqual(h.buildApps.sort(), ["aaa111", "bbb222", "ccc333"], "the round under way names its applications");
  // Two sites at once; the two Workday forms one after the other.
  assert.equal(h.overlap(), 2);
  assert.ok(refills.indexOf("refill:aaa111") < refills.indexOf("refill:ccc333"));
  const state = JSON.parse(await readFile(join(h.stateDir, "ship.json"), "utf8")) as ShipState;
  assert.equal(state.runner, undefined);
  assert.deepEqual(state.pending, []);
});

test("a refill that fails makes the ship fail, and the others still run", async () => {
  const h = await harness({ apps: [app("bad", "https://a.example/"), app("good", "https://b.example/")], words: ["bad", "good"] });
  assert.equal(await shipCommand(h.ctx)(), false);
  assert.ok(h.lines.some((line) => line.startsWith("bad FAILED")));
  assert.ok(h.events.includes("refill:good"));
});

test("no quiet moment in time: the hold is released and nothing is swapped", async () => {
  const h = await harness({ replies: { "update-hold:lock": Array(1000).fill("Not locked: Acme is being filled.") } });
  await assert.rejects(shipCommand(h.ctx)(), new RegExp(`No quiet moment in ${QUIET_WAIT_MS / 60_000} minutes`));
  assert.ok(h.events.includes("update-hold:release"));
  assert.ok(!h.events.includes("swap"));
  // The drain was renewed while it waited, so queued fills stayed held.
  assert.ok(h.events.filter((event) => event === "update-hold:drain").length > 5);
});

test("a loaded build without the hold: the ship waits until no fill runs, then swaps", async () => {
  const h = await harness({ replies: { "update-hold:drain": ["No such application. It may have been removed."] }, busySnapshots: 3 });
  assert.equal(await shipCommand(h.ctx)(), true);
  assert.deepEqual(h.events, ["build", "update-hold:drain", "swap", "reload"]);
});

test("a reload refused for a report opened after the lock is tried again", async () => {
  const h = await harness({ replies: { reload: ["Not reloaded: the applicant is writing a report. Try again when it is sent."] } });
  assert.equal(await shipCommand(h.ctx)(), true);
  assert.equal(h.events.filter((event) => event === "reload").length, 2);
});

// The first live ship: its refill went out while commands still reached the
// old worker's connection, and failed with "The extension did not answer".
test("refills wait until the reloaded extension answers on the new build", async () => {
  const h = await harness({ apps: [app("aaa111", "https://a.example/")], words: ["aaa111"], notReady: 3 });
  assert.equal(await shipCommand(h.ctx)(), true);
  const reload = h.events.indexOf("reload");
  assert.deepEqual(h.events.slice(reload + 1), ["ready?", "ready?", "ready?", "ready?", "refill:aaa111"], "refills start only once the extension answers on the new build");
});

test("an extension that never answers on the new build fails the ship before any refill", async () => {
  const h = await harness({ apps: [app("aaa111", "https://a.example/")], words: ["aaa111"], notReady: 1000 });
  await assert.rejects(shipCommand(h.ctx)(), /did not answer on the new build within 120 s/);
  assert.ok(!h.events.includes("refill:aaa111"));
});

test("a reload that keeps failing releases the hold so the applicant's fills start again", async () => {
  const h = await harness({ replies: { reload: Array(100).fill("Not reloaded: the applicant is writing a report. Try again when it is sent.") } });
  await assert.rejects(shipCommand(h.ctx)(), /did not reload/);
  assert.equal(h.events.at(-1), "update-hold:release");
});

test("an unknown application is refused before anything is built", async () => {
  const h = await harness({ words: ["nope"] });
  await assert.rejects(shipCommand(h.ctx)(), /No application matches "nope"/);
  assert.deepEqual(h.events, []);
});

test("a second ship joins the running one and prints its results without building", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "lane-ship-"));
  await writeFile(join(stateDir, "ship.json"), JSON.stringify({ runner: { pid: 1, since: T, phase: "building" }, pending: [], done: {} }));
  const h = await harness({
    stateDir,
    apps: [app("aaa111", "https://a.example/")],
    words: ["aaa111"],
    alive: (pid) => pid === 1,
    // The running ship takes the request and finishes it.
    onSleep: async (clock) => {
      const state = JSON.parse(await readFile(join(stateDir, "ship.json"), "utf8")) as ShipState;
      if (!state.pending.length) return;
      for (const request of state.pending) state.done[request.id] = { at: clock, results: [{ app: "aaa111", ok: true, output: "verified" }] };
      state.pending = [];
      await writeFile(join(stateDir, "ship.json"), JSON.stringify(state));
    },
  });
  assert.equal(await shipCommand(h.ctx)(), true);
  assert.ok(h.lines[0].startsWith("Joined the ship already running (pid 1, building)"));
  assert.ok(h.lines.some((line) => line.includes("verified")));
  assert.deepEqual(h.events, []);
});

test("a ship whose runner died takes over its waiting requests", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "lane-ship-"));
  const orphan = { id: "orphan", apps: ["bbb222"], reason: "repair", at: T, pid: 2 };
  await writeFile(join(stateDir, "ship.json"), JSON.stringify({ runner: { pid: 1, since: T, phase: "building" }, pending: [orphan], done: {} }));
  const h = await harness({
    stateDir,
    apps: [app("aaa111", "https://a.example/"), app("bbb222", "https://b.example/")],
    words: ["aaa111"],
    alive: () => false,
  });
  assert.equal(await shipCommand(h.ctx)(), true);
  assert.equal(h.events.filter((event) => event === "build").length, 1);
  assert.ok(h.events.includes("refill:aaa111") && h.events.includes("refill:bbb222"));
  const state = JSON.parse(await readFile(join(stateDir, "ship.json"), "utf8")) as ShipState;
  assert.ok(state.done.orphan?.results[0]?.ok);
});

// 2026-12-14: a ship held the queue while the applicant waited on five fills;
// their reload to free it killed all five. A ship now waits, holding nothing,
// until the applicant's own fills are done.
test("a ship waits, holding nothing, while the applicant's own fills run, then ships", async () => {
  // The first two snapshots are the name check and the round's; the next
  // three show the applicant's fill still running.
  const h = await harness({ apps: [app("aaa111", "https://a.example/")], words: ["aaa111"], busySnapshots: 5 });
  assert.equal(await shipCommand(h.ctx)(), true);
  assert.deepEqual(h.events.slice(0, 4), ["build", "update-hold:drain", "update-hold:lock", "swap"], "nothing is held until the applicant's fill ends");
  assert.ok(h.lines.some((line) => /^Waiting for the applicant's fills, holding nothing: busy\./.test(line)));
});

test("an application the ship refills does not count as the applicant's fill", async () => {
  const h = await harness({ apps: [app("aaa111", "https://a.example/", "filling")], words: ["aaa111"] });
  assert.equal(await shipCommand(h.ctx)(), true);
  assert.ok(!h.lines.some((line) => /Waiting for the applicant's fills/.test(line)));
});

test("--now holds the applicant's fills at once, as before", async () => {
  const h = await harness({ apps: [app("aaa111", "https://a.example/")], words: ["--now", "aaa111"], busySnapshots: 50 });
  assert.equal(await shipCommand(h.ctx)(), true);
  assert.deepEqual(h.events.slice(0, 2), ["build", "update-hold:drain"]);
  assert.ok(!h.lines.some((line) => /Waiting for the applicant's fills/.test(line)));
  assert.ok(h.events.includes("refill:aaa111"), "--now before the application still names it");
});

// Each request keeps its own --now: a joined ship's was lost, and the round
// followed the runner's command line instead.
test("a waiting request shipped with --now holds at once, whatever the runner's own flags", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "lane-ship-"));
  const joined = { id: "joined", apps: ["bbb222"], reason: "repair", at: T, pid: 2, now: true };
  await writeFile(join(stateDir, "ship.json"), JSON.stringify({ runner: { pid: 1, since: T, phase: "building" }, pending: [joined], done: {} }));
  const h = await harness({
    stateDir,
    apps: [app("aaa111", "https://a.example/"), app("bbb222", "https://b.example/")],
    words: ["aaa111"],
    busySnapshots: 50,
  });
  assert.equal(await shipCommand(h.ctx)(), true);
  assert.ok(!h.lines.some((line) => /Waiting for the applicant's fills/.test(line)), "the --now request is not made to wait");
  const own = JSON.parse(await readFile(join(stateDir, "ship.json"), "utf8")) as ShipState;
  assert.ok(own.done.joined?.results.length);
});

test("fills that keep running past the wait fail the ship with nothing held or swapped", async () => {
  const h = await harness({ apps: [app("aaa111", "https://a.example/")], words: ["aaa111"], busySnapshots: 10_000 });
  await assert.rejects(shipCommand(h.ctx)(), /The applicant's fills kept running for 20 minutes \(busy\)\. Nothing was held or swapped/);
  assert.deepEqual(h.events, ["build"]);
  assert.equal(APPLICANT_WAIT_MS, 20 * 60_000);
});

test("--help prints the usage and builds nothing; an unknown flag is refused", async () => {
  const help = await harness({ words: ["--help"] });
  assert.equal(await shipCommand(help.ctx)(), true);
  assert.deepEqual(help.events, []);
  assert.match(help.lines.join("\n"), /^Usage: lane ship/);
  const typo = await harness({ apps: [app("aaa111", "https://a.example/")], words: ["aaa111", "--noww"] });
  await assert.rejects(shipCommand(typo.ctx)(), /does not take --noww/);
  assert.deepEqual(typo.events, []);
  // A --reason value is not a flag, and --now is known.
  const fine = await harness({ apps: [app("aaa111", "https://a.example/")], words: ["aaa111", "--reason", "page", "--now"] });
  assert.equal(await shipCommand(fine.ctx)(), true);
});

test("an application without a repair is refused before anything is built", async () => {
  const h = await harness({ apps: [app("aaa111", "https://a.example/"), app("bbb222", "https://b.example/")], words: ["aaa111", "bbb222"] });
  h.ctx.hasRepair = async (id) => id === "aaa111";
  await assert.rejects(shipCommand(h.ctx)(), /No repair is open on bbb222.*Nothing was built/);
  assert.deepEqual(h.events, []);
});

test("an extension still connecting after a backend restart is waited for", async () => {
  const h = await harness({
    apps: [app("aaa111", "https://a.example/")],
    replies: { "update-hold:drain": ["The extension is not connected.", "The extension is not connected."] },
    words: ["aaa111"],
  });
  assert.equal(await shipCommand(h.ctx)(), true);
  assert.deepEqual(h.events.slice(0, 4), ["build", "update-hold:drain", "update-hold:drain", "update-hold:drain"]);
  assert.ok(h.lines.some((line) => /not connected yet/.test(line)));
});

test("the ship ends on one summary line naming each refill's verdict", async () => {
  const h = await harness({ apps: [app("bad", "https://a.example/"), app("good", "https://b.example/")], words: ["bad", "good"] });
  assert.equal(await shipCommand(h.ctx)(), false);
  assert.match(h.lines.at(-1)!, /^Ship summary: .*bad FAILED.*good ok.*1 failed/);
});
