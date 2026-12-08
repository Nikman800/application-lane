import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { findDefects, summarizeEvidence, type Evidence } from "../scripts/repair-evidence";
import {
  NO_PROGRESS_LIMIT,
  OWNER_LAPSE_MS,
  SETTLE_MS,
  claim,
  defectId,
  explain,
  EVIDENCE_KEEP_MS,
  repairCaptures,
  fromFixingFlag,
  lapse,
  buildKey,
  mayRetry,
  openRepair,
  outcome,
  published,
  recordAttempt,
  recordCleanup,
  release,
  section,
  verifyLive,
  type Defect,
  type Found,
} from "../src/shared/repairs";
import { createApp, pruneCaptures, readRepairs } from "../src/server/app";
import { configSchema } from "../src/server/store";

const APP = "f00dcafe-0000-4000-8000-000000000001";
const defect = (kind: Defect["kind"], field: string, detail = "x"): Defect => ({ id: defectId(kind, field, detail), kind, field, detail, status: "open" });
const found = (...defects: Defect[]): Found => ({ defects, userActions: [] });
const city = defect("lost-value", "City");
const degree = defect("widget", "Degree");

test("report intake queues a tracked application before the fixer claims it", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lane-report-repair-"));
  const cfg = configSchema.parse({ token: "repair-fixture-token-".repeat(3), model: "fixture", endpoint: "http://127.0.0.1:9/v1" });
  const previous = process.env.LANE_DEV_TOOLS;
  process.env.LANE_DEV_TOOLS = "1";
  const { server } = await createApp(cfg, directory).finally(() => {
    if (previous === undefined) delete process.env.LANE_DEV_TOOLS;
    else process.env.LANE_DEV_TOOLS = previous;
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const headers = { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" };
  const report = { id: randomUUID(), applicationId: APP, createdAt: Date.now(), category: "wrong-value", note: "The city was incorrect.",
    tab: { tabId: 3, url: "https://careers.example/apply", title: "Apply" }, extension: { version: "test", contentVersion: "test" }, frames: [] };
  const post = (data: object) => fetch(`${url}/v1/issues`, { method: "POST", headers, body: JSON.stringify(data) });
  try {
    assert.equal((await post(report)).status, 201);
    const queued = (await readRepairs(directory))[APP];
    assert.equal(queued.state, "needs-fixing");
    assert.equal(queued.owner, undefined);
    assert.ok(queued.live?.queuedAt);
    assert.deepEqual(queued.evidence.map(({ id }) => id), [report.id]);
    assert.equal((await post(report)).status, 201);
    assert.deepEqual((await readRepairs(directory))[APP], queued);
    const submitted = { ...report, id: randomUUID(), applicationId: randomUUID(), application: { workflowStage: "submitted" } };
    assert.equal((await post(submitted)).status, 201);
    assert.equal((await readRepairs(directory))[submitted.applicationId], undefined);
    assert.equal((await fetch(`${url}/v1/issues/${report.id}`, { method: "DELETE", headers })).status, 200);
    assert.equal((await readRepairs(directory))[APP].state, "released");
  } finally {
    server.close();
  }
});

test("repair evidence ties changes and loading controls to the capture without dumping request data", () => {
  const capture: Evidence = { id: "check", applicationId: APP, frames: [{ observation: { pendingFields: ["Clearance"],
    fields: [{ label: "Major", kind: "select", required: true, value: "Data Science" }] } }] };
  const before: Evidence = { id: "before", applicationId: APP, frames: [{ observation: { fields: [{ label: "Major", kind: "select", required: true, value: "" }] } }] };
  const summary = summarizeEvidence(capture, [], [
    { request: { method: "GET", url: "https://careers.example/ExtraInformationDictionary?limit=1&secret=test-secret" }, response: { status: 400 } },
    { request: { method: "POST", url: "https://careers.example/education" }, response: { status: 400, content: { text: "Validation Successful" } } },
  ], "Major", before);
  assert.equal(summary.captureId, "check");
  assert.deepEqual(summary.loading, ["Clearance"]);
  assert.equal(summary.changedAfterReload?.[0].after, "Data Science");
  assert.equal(summary.requests[0].kind, "saved option lookup");
  assert.equal(summary.requests[1].validation, "response says validation successful");
  assert.doesNotMatch(JSON.stringify(summary), /secret/);
  assert.equal(findDefects(capture).defects.find((item) => item.field === "Clearance")?.kind, "widget");
});

test("a manual cleanup stays open until a verified refill reproduces the fix", () => {
  const open = claim(openRepair(undefined, { applicationId: APP, ...found(degree) }, 1), "fixer", 2, "fixing Degree");
  const cleaned = recordCleanup(open, [degree.id], "manual", 3);
  const check = { capture: "unchanged", settledMs: SETTLE_MS, codeChanged: true, found: found(), confirmed: [degree.id] };
  const unchanged = verifyLive(cleaned, check, 4);
  assert.equal(unchanged.ok, false);
  assert.equal(unchanged.repair.defects[0].cleanedIn, "manual");
  const handoff = release(cleaned, 4, "The repaired page is ready");
  assert.equal(handoff.nextAction, undefined);
  assert.equal(handoff.defects[0].status, "open");
  const verified = verifyLive(handoff, { ...check, proven: [degree.id] }, 5);
  assert.equal(verified.ok, true);
  const repeated = verifyLive(verified.repair, { ...check, found: found(degree) }, 6);
  assert.equal(repeated.ok, false);
  assert.equal(repeated.repair.state, "needs-fixing");
  assert.equal(repeated.repair.verification, undefined);
  assert.equal(repeated.repair.defects[0].cleanedIn, undefined);
});

// What a fill's capture or a report shows, read the way the repair records
// need it: a blank required field alone is no defect; the fill
// saying it had the answer and failed makes it one; what only the applicant
// can do is listed for them.
test("a capture's defects are what the software can fix, apart from what the applicant must do", () => {
  const evidence: Evidence = {
    id: "capture-1",
    tab: { ats: "Workday" },
    application: {
      missing: [
        "Degree: not filled (the list did not open).",
        'Left "Signature" for you: type your full name to sign.',
        "Required: Middle name (left alone: your edit lock holds it)",
        "Please complete the CAPTCHA before continuing.",
      ],
      attempts: [{ status: "needs-review", note: "Review the items below.", completedAt: 1 }],
    },
    frames: [{ observation: { fields: [
      { label: "Degree", kind: "select", required: true, value: "", options: ["Bachelor's", "Master's"] },
      { label: "Phone extension", kind: "text", required: true, value: "" },
      { label: "Postal code", kind: "text", required: true, value: "ABCDE", invalid: true },
      { label: "City", kind: "text", required: true, value: "", fillWarning: "The site cleared the value after it was filled." },
    ] } }],
  };
  const result = findDefects(evidence);
  const byField = Object.fromEntries(result.defects.map((item) => [item.field, item.kind]));
  assert.equal(byField.Degree, "widget");
  assert.equal(byField["Postal code"], "rejected");
  assert.equal(byField.City, "lost-value");
  // Empty and required, with nothing saying an answer existed: not a defect.
  assert.equal(byField["Phone extension"], undefined);
  assert.ok(result.userActions.some((action) => /Signature/.test(action)));
  assert.ok(result.userActions.some((action) => /Middle name.*Unlock empty fields/.test(action)));
  assert.ok(result.userActions.some((action) => /CAPTCHA/.test(action)));
  assert.ok(!result.defects.some((item) => /Signature|Middle name|CAPTCHA/i.test(`${item.field} ${item.detail}`)));
});

test("a repair is needed, owned, and released only when every targeted defect is gone on a settled page", () => {
  let repair = openRepair(undefined, { applicationId: APP, evidence: { kind: "report", id: "r1" }, ...found(city, degree) }, 1000);
  assert.equal(section(repair), "needs fixing");
  repair = claim(repair, "fixer", 2000, "port the address fix");
  assert.equal(section(repair), "being fixed");
  // Too soon after the fill: the site's late changes could still undo it.
  const early = verifyLive(repair, { capture: "c0", settledMs: SETTLE_MS - 1, found: found(), codeChanged: true }, 3000);
  assert.equal(early.ok, false);
  assert.match((early as { why: string }).why, /settled/);
  // One of two fixed: progress, not a verified repair.
  const half = verifyLive(repair, { capture: "c1", build: "abc", settledMs: SETTLE_MS, found: found(degree), codeChanged: true }, 4000);
  assert.equal(half.ok, false);
  assert.equal(section(half.repair), "being fixed");
  assert.equal(outcome(half.repair), "partial");
  assert.deepEqual(half.repair.attempts.at(-1)!.resolved, [city.id]);
  // Both gone, but a new problem appeared: still not released.
  const newly = defect("rejected", "Email");
  const worse = verifyLive(half.repair, { capture: "c2", settledMs: SETTLE_MS, found: found(newly), codeChanged: true }, 5000);
  assert.equal(worse.ok, false);
  assert.match((worse as { why: string }).why, /1 newly found/);
  // Everything gone: released, verified live, its regression pending.
  const done = verifyLive(worse.repair, { capture: "c3", build: "abd", settledMs: SETTLE_MS + 5000, found: found(), codeChanged: true }, 6000);
  assert.equal(done.ok, true);
  assert.equal(section(done.repair), undefined);
  assert.equal(done.repair.verification?.capture, "c3");
  assert.equal(done.repair.regression, "pending");
  assert.equal(outcome(done.repair), "fixed");
  // Published only once the cause is on the record, which outlasts the note.
  assert.throws(() => published(done.repair, "1234567", 7000), /No cause on the record/);
  const explained = explain(done.repair, "  The City list loads its options only once opened,\n so the fill read it as empty. ", 6500);
  assert.equal(explained.cause, "The City list loads its options only once opened, so the fill read it as empty.");
  assert.throws(() => explain(done.repair, "   ", 6500), /Say why/);
  assert.equal(release(explained, 6600, "the rest is theirs").cause, explained.cause, "a later note leaves the cause");
  assert.equal(published(explained, "1234567", 7000).regression, "published");
  // Seen again later: back in the queue.
  const again = openRepair(done.repair, { applicationId: APP, evidence: { kind: "capture", id: "c4" }, ...found(city) }, 8000);
  assert.equal(section(again), "needs fixing");
  assert.equal(again.verification, undefined);
});

test("a defect described in words is resolved only when the fixer confirms it", () => {
  const words: Defect = { ...defect("other", "", "Languages were left empty"), manual: true };
  const repair = claim(openRepair(undefined, { applicationId: APP, ...found(words) }, 1), "fixer", 2);
  // A capture that does not mention it proves nothing.
  const silent = verifyLive(repair, { capture: "c1", settledMs: SETTLE_MS, found: found(), codeChanged: true }, 3);
  assert.equal(silent.ok, false);
  const confirmed = verifyLive(repair, { capture: "c2", settledMs: SETTLE_MS, found: found(), codeChanged: true, confirmed: [words.id] }, 4);
  assert.equal(confirmed.ok, true);
  // The old being-fixed flag carries over the same way.
  const carried = fromFixingFlag(APP, { since: 10, note: "Litware: address and languages" }, 20);
  assert.equal(section(carried), "being fixed");
  assert.equal(carried.defects[0].manual, true);
});

test("a new build loaded starts the count of refills that changed nothing again", () => {
  let repair = claim(openRepair(undefined, { applicationId: APP, ...found(city) }, 1), "fixer", 2);
  const old = buildKey({ commit: "abc123+changes", builtAt: 1000 });
  const loaded = buildKey({ commit: "abc123+changes", builtAt: 900_000 });
  for (let n = 0; n < NO_PROGRESS_LIMIT; n++) repair = recordAttempt(repair, { reason: "repair", build: old, capture: `c${n}`, found: found(city) }, 10 + n);
  assert.match(repair.blocker || "", /changed nothing/);
  assert.equal(mayRetry(repair, "repair", old).ok, false);
  // The same commit rebuilt is another build: the refill may run.
  assert.equal(mayRetry(repair, "repair", loaded).ok, true);
  // A check on it that changes nothing does not block at once.
  repair = recordAttempt(repair, { reason: "repair", build: loaded, capture: "c7", found: found(city) }, 30);
  assert.equal(repair.blocker, undefined);
  assert.equal(mayRetry(repair, "repair", loaded).ok, true);
  for (let n = 0; n < NO_PROGRESS_LIMIT - 1; n++) repair = recordAttempt(repair, { reason: "repair", build: loaded, capture: `d${n}`, found: found(city) }, 40 + n);
  assert.equal(mayRetry(repair, "repair", loaded).ok, false);
});

test("refills need a reason, and stop after refills that change nothing", () => {
  let repair = claim(openRepair(undefined, { applicationId: APP, ...found(city) }, 1), "fixer", 2);
  assert.equal(mayRetry(repair, undefined).ok, false);
  assert.equal(mayRetry(repair, "repair").ok, true);
  for (let n = 0; n < NO_PROGRESS_LIMIT; n++) repair = recordAttempt(repair, { reason: "page", capture: `c${n}`, found: found(city) }, 10 + n);
  assert.match(repair.blocker || "", /changed nothing/);
  assert.equal(mayRetry(repair, "profile").ok, false);
  // A check after a fix that resolves a defect lifts the block.
  const town = defect("lost-value", "Town");
  const twice = recordAttempt(repair, { reason: "repair", capture: "c8", found: found(city, town) }, 20);
  const fixed = recordAttempt(twice, { reason: "repair", capture: "c9", found: found(town) }, 21);
  assert.equal(fixed.blocker, undefined);
  assert.equal(mayRetry(fixed, "repair").ok, true);
  // Given back with its defect open, saying why: the record keeps it open.
  const back = release(repair, 100, "The site refuses the city list; the applicant picks it.");
  assert.equal(section(back), undefined);
  assert.equal(back.defects[0].status, "open");
  assert.equal(outcome(back), "blocked");
  // A repair with a regression and no live check is not "fixed".
  assert.equal(outcome({ ...repair, blocker: undefined, regression: "pending" }), "needs-live-check");
});

test("an owner gone quiet gives the repair back with its defects open, and the old flags carry over", async () => {
  const repair = claim(openRepair(undefined, { applicationId: APP, ...found(city) }, 1), "subagent-3", 1000);
  assert.equal(lapse(repair, 1000 + OWNER_LAPSE_MS - 1), repair);
  const lapsed = lapse(repair, 1000 + OWNER_LAPSE_MS);
  assert.equal(section(lapsed), "needs fixing");
  assert.equal(lapsed.owner, undefined);
  assert.equal(lapsed.defects[0].status, "open");
  assert.match(lapsed.note || "", /subagent-3 stopped/);

  const directory = await mkdtemp(join(tmpdir(), "lane-repairs-"));
  await writeFile(join(directory, "fixing.json"), JSON.stringify({ [APP]: { since: 5, note: "Acme: education entries" } }));
  const now = 5 + OWNER_LAPSE_MS + 1;
  const repairs = await readRepairs(directory, now);
  assert.equal(existsSync(join(directory, "fixing.json")), false);
  // Carried over, and its owner has been quiet since: back in the queue.
  assert.equal(section(repairs[APP]), "needs fixing");
  assert.match(repairs[APP].defects[0].detail, /education entries/);
  assert.deepEqual(JSON.parse(await readFile(join(directory, "repairs.json"), "utf8"))[APP].state, "needs-fixing");
});

// A file the lane has no document for (a photo) is the applicant's to
// attach; an unattached résumé is the fill's (Bask Health's Workable form).
test("only an unattached document the lane makes is an upload defect", async () => {
  const { findDefects } = await import("../scripts/repair-evidence");
  const found = findDefects({ id: "c1", application: { missing: ["Choose a file manually: Photo Choose file", "Choose a file manually: Resume"] } });
  assert.deepEqual(found.defects.map((defect) => [defect.kind, defect.field]), [["upload", "Resume"]]);
  assert.match(found.userActions.join(" "), /Photo/);
});

test("a list that holds an option's code is no wrong value when the option's text is among its options", () => {
  // An Avature page's selects hold codes ("233") for options shown as text.
  const found = findDefects({ id: "c2", frames: [{ observation: { fields: [
    { label: "Country", kind: "select", value: "233", valueText: "United States", options: ["Mexico", "United States"] },
    { label: "Region", kind: "select", value: "4802", valueText: "Atlantis", options: ["Ohio", "Texas"] },
  ] } }] });
  assert.deepEqual(found.defects.map((defect) => defect.field), ["Region"]);
});

// A list the fill could not pick from, answered on the page afterwards (by the
// applicant or the fixer): the last fill's note about it is out of date, and a
// corrected page must be able to be handed back.
test("a fill's failure note for a field the page now shows answered is no defect", () => {
  const missing = ["Veteran status: not filled (Paused, protected, stale, or focused field. The field already failed in this fill.).", "Site validation failed: Veteran status", "Ethnicity: not filled (The field already failed in this fill.)."];
  const fields = [{ label: "Veteran status", kind: "combobox", required: true, value: "I am not a Veteran" }, { label: "Ethnicity", kind: "combobox", required: true, value: "" }];
  const found = findDefects({ id: "c", applicationId: APP, application: { missing }, frames: [{ observation: { fields } }] });
  assert.deepEqual(found.defects.map((defect) => defect.field), ["Ethnicity"]);
});

// One SuccessFactors page, refilled twice without changing: both education
// rows' Status read right but invalid, Location kept the site's "United
// States", Language read well. One fill's late fallback wrote Status, the
// next did not, so only the second left "filled in by the site" notes, and
// the AI step worded its leave notes differently. The repair record showed
// Status and Language resolved, then open again (2026-12-08).
const twoRows = (): Evidence["frames"] => [{ observation: { fields: [
  { label: "Status", kind: "combobox", value: "In Progress", invalid: true, section: "Formal Education", index: 0 },
  { label: "Status", kind: "combobox", value: "Completed", invalid: true, section: "Formal Education", index: 1 },
  { label: "Location", kind: "combobox", value: "United States", section: "Employment History", index: 0 },
  { label: "Location", kind: "combobox", value: "United States", section: "Formal Education", index: 0 },
  { label: "Language", kind: "combobox", value: "English US", section: "", index: 0 },
] } }];
test("the same page refilled twice gets the same verdict, whatever the fill's notes said", () => {
  const first = findDefects({ id: "refill-1", frames: twoRows(), application: { missing: [
    "Site validation failed: Status",
    'Left "If Employee Referral, Provide Name" for you: AI read your saved details and left it: No saved employee referral name.',
  ] } });
  const second = findDefects({ id: "refill-2", frames: twoRows(), application: { missing: [
    "Site validation failed: Status",
    'Status: "In Progress" was filled in by the site from your resume and not corrected. Check it.',
    'Status: "Completed" was filled in by the site from your resume and not corrected. Check it.',
    'Location: "United States" was filled in by the site from your resume and not corrected. Check it.',
    'Left "If Employee Referral, Provide Name" for you: AI read your saved details and left it: No saved source provides an employee referral name.',
  ] } });
  const ids = (found: Found) => found.defects.map((item) => item.id).sort();
  assert.deepEqual(ids(second), ids(first), "the same page gets the same defects on every refill");
  // Each Status row is its own defect, and only the invalid rows are.
  assert.deepEqual(ids(first), [
    defectId("rejected", "status", "", { section: "Formal Education", index: 0 }),
    defectId("rejected", "status", "", { section: "Formal Education", index: 1 }),
  ]);
  assert.ok(first.defects.some((item) => item.field === "Status (Formal Education, row 2)"));
  // A value the site filled and nothing shows wrong is the applicant's to check.
  assert.ok(second.userActions.includes('Check "Location": the site filled "United States" from your resume.'));
  // The record keeps one "answer it yourself" per question, in its newest words.
  const record = recordAttempt(recordAttempt(openRepair(undefined, { applicationId: APP, ...first }, 1), { reason: "repair", capture: "refill-1", found: first }, 2),
    { reason: "repair", capture: "refill-2", found: second }, 3);
  assert.deepEqual(record.attempts.at(-1)!.resolved, [], "nothing reads resolved on an unchanged page");
  assert.deepEqual(record.attempts.at(-1)!.added, []);
  assert.deepEqual(record.userActions.filter((action) => action.includes("Employee Referral")),
    ['Answer "If Employee Referral, Provide Name": AI read your saved details and left it: No saved source provides an employee referral name.']);
});

test("a row that reads well no longer hides the same label's broken row", () => {
  const frames: Evidence["frames"] = [{ observation: { fields: [
    { label: "Status", kind: "combobox", value: "Completed", section: "Formal Education", index: 0 },
    { label: "Status", kind: "combobox", value: "", section: "Formal Education", index: 1 },
  ] } }];
  const found = findDefects({ id: "c", frames, application: { missing: ["Status: not filled (No exact dropdown option)."] } });
  assert.deepEqual(found.defects.map((item) => item.field), ["Status (Formal Education, row 2)"], "the empty row is still a defect");
});

test("a defect recorded before places were in ids stays open while any row shows it, and resolves when none does", () => {
  const legacy: Defect = { id: defectId("rejected", "status", "x"), kind: "rejected", field: "Status", detail: "x", status: "open" };
  const repair = openRepair(undefined, { applicationId: APP, defects: [legacy], userActions: [] }, 1);
  const seen = recordAttempt(repair, { reason: "repair", capture: "a", found: findDefects({ id: "a", frames: twoRows(), application: { missing: [] } }) }, 2);
  assert.equal(seen.defects.find((item) => item.id === legacy.id)?.status, "open");
  assert.deepEqual(seen.attempts.at(-1)!.added, [], "its rows are the same defect, not new ones");
  const fixed: Evidence["frames"] = [{ observation: { fields: [
    { label: "Status", kind: "combobox", value: "Completed", section: "Formal Education", index: 0 },
  ] } }];
  const gone = recordAttempt(seen, { reason: "repair", capture: "b", found: findDefects({ id: "b", frames: fixed, application: { missing: [] } }) }, 3);
  assert.equal(gone.defects.find((item) => item.id === legacy.id)?.status, "resolved");
});

test("a note naming no field is the same defect when only its counts change", () => {
  const one = findDefects({ id: "a", application: { missing: ["AI suggestions were not filled automatically: 3 fields need review."] } });
  const two = findDefects({ id: "b", application: { missing: ["AI suggestions were not filled automatically: 5 fields need review."] } });
  assert.deepEqual(one.defects.map((item) => item.id), two.defects.map((item) => item.id));
});

test("a field the fill could not pick but that reads a value the site accepts is the applicant's to check, not a defect", () => {
  const frames: Evidence["frames"] = [{ observation: { fields: [
    { label: "Location", kind: "combobox", value: "United States", section: "Formal Education", index: 0, fillWarning: "No exact dropdown option. Search or select manually." },
    { label: "Degree", kind: "combobox", value: "", section: "Formal Education", index: 0, fillWarning: "No exact dropdown option. Search or select manually." },
    { label: "City", kind: "text", value: "Contoso", section: "", index: 0, fillWarning: "The site cleared the value that was filled." },
  ] } }];
  const found = findDefects({ id: "c", frames, application: { missing: [] } });
  assert.deepEqual(found.defects.map((item) => item.field).sort(), ["City", "Degree"], "only the empty list and the cleared value are defects");
  assert.ok(found.userActions.some((action) => action.startsWith('Check "Location": it reads "United States"')));
});

test("lane evidence lists the fill's decisions for a field apart from its writes", () => {
  const events = [
    { t: 10, kind: "write", data: { trace: "field", key: "graduated", label: "Status", current: "Completed", invalid: true, values: ["Graduated", "Completed"] } },
    { t: 11, kind: "write", data: { trace: "outcome", key: "graduated", status: "skipped", reason: "The site's value is already right." } },
    { t: 12, kind: "write", data: { trace: "field", key: "city", label: "City", current: "", values: ["Contoso"] } },
    { t: 13, kind: "write", data: { trace: "outcome", key: "city", status: "filled" } },
    { t: 14, kind: "value", data: { label: "Status", value: "Completed", cause: "site" } },
  ];
  const summary = summarizeEvidence({ id: "c" }, events, [], "Status");
  assert.deepEqual(summary.decisions, [
    { ms: 10, key: "graduated", label: "Status", current: "Completed", invalid: true, values: ["Graduated", "Completed"] },
    { ms: 11, key: "graduated", status: "skipped", reason: "The site's value is already right." },
  ]);
  assert.deepEqual(summary.changes.map((change) => change.kind), ["value"], "decisions are not listed as writes");
});

// A form refilled ten times kept only its last three captures, and the one a
// release was verified on was gone six minutes later (2026-12-08).
test("captures a repair names are kept past the per-page limit, until it has been handed back a while", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lane-captures-"));
  const folder = join(directory, "captures");
  await mkdir(folder, { recursive: true });
  const ids = Array.from({ length: 6 }, (_, at) => `00000000-0000-4000-8000-00000000000${at}`);
  for (const [at, id] of ids.entries())
    await writeFile(join(folder, `${id}.json`), JSON.stringify({ id, createdAt: at, tab: { url: "https://acme.example/apply/form" } }));
  const now = 10 * EVIDENCE_KEEP_MS;
  const open = openRepair(undefined, { applicationId: APP, defects: [{ ...city, seenIn: ids[0] }], userActions: [] }, now);
  const verified = { ...open, attempts: [{ at: now, reason: "repair" as const, capture: ids[1], resolved: [], remaining: [], added: [], progress: false }] };
  const keep = repairCaptures({ [APP]: verified }, now);
  assert.deepEqual([...keep].sort(), [ids[0], ids[1]]);
  await pruneCaptures(directory, { total: 80, perPage: 3 }, keep);
  const left = ids.filter((id) => existsSync(join(folder, `${id}.json`)));
  assert.deepEqual(left, [ids[0], ids[1], ids[3], ids[4], ids[5]], "the repair's captures stay, besides the page's newest three");
  // Handed back long ago: its captures go back under the limits.
  const old = { ...verified, state: "released" as const, updatedAt: now - EVIDENCE_KEEP_MS - 1 };
  assert.equal(repairCaptures({ [APP]: old }, now).size, 0);
});
