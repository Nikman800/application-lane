import { test } from "node:test";
import assert from "node:assert/strict";
import { freshRefill } from "../src/extension/background/fresh-refill";

const finished = [{ completedAt: 1 }] as never[];
const app = (status: string, extra: Record<string, unknown> = {}) => ({ status, note: "", explicitFill: false, attempts: finished, ...extra }) as never;

test("newly drawn fields refill a waiting application, but not while the fixer has the form", () => {
  assert.equal(freshRefill(app("awaiting-user"), false, undefined), true);
  assert.equal(freshRefill(app("awaiting-user"), false, "released"), true);
  assert.equal(freshRefill(app("awaiting-user"), false, "needs-fixing"), true);
  // The fixer's hand corrections draw dependent lists: no fill races them.
  assert.equal(freshRefill(app("awaiting-user"), false, "being-fixed"), false);
  assert.equal(freshRefill(app("ready"), true, "being-fixed"), false);
  // As before: a Ready form only for a value the site cleared, and only after a finished fill.
  assert.equal(freshRefill(app("ready"), true, undefined), true);
  assert.equal(freshRefill(app("ready"), false, undefined), false);
  assert.equal(freshRefill(app("awaiting-user", { attempts: [] }), false, undefined), false);
  assert.equal(freshRefill(app("awaiting-user", { explicitFill: true }), false, undefined), false);
  assert.equal(freshRefill(app("paused", { note: "You interacted with this application, so…" }), false, undefined), true);
});
