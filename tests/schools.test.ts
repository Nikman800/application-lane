import assert from "node:assert/strict";
import { test } from "node:test";
import { schoolNames } from "../src/shared/schools";

test("finds the formal name and short name for IIT Bombay in either direction", () => {
  assert.ok(
    schoolNames("IIT Bombay").includes("Indian Institute of Technology Bombay"),
  );
  assert.ok(
    schoolNames("Indian Institute of Technology Bombay").includes("IIT Bombay"),
  );
});

test("keeps IIT Delhi and IIT Madras distinct from IIT Bombay and from IIT on its own", () => {
  assert.ok(
    schoolNames("IIT Delhi").includes("Indian Institute of Technology Delhi"),
  );
  assert.ok(
    schoolNames("IIT Madras").includes("Indian Institute of Technology Madras"),
  );
  assert.ok(!schoolNames("IIT Delhi").includes("IIT Bombay"));
  assert.ok(!schoolNames("IIT Madras").includes("IIT Bombay"));
  assert.deepEqual(schoolNames("IIT"), []);
});

// A SuccessFactors School search finds only what is typed, and lists
// "MICHIGAN STATE UNIV (ALL CAMPUSES)": the shortened name is tried early.
test("a university's shortened name is among the first wordings tried", () => {
  assert.ok(schoolNames("Michigan State University").slice(0, 2).includes("Michigan State Univ"), "the shortened name comes early");
});

// A SuccessFactors School list names a polytechnic by its short name.
test("a polytechnic's short name is among the first wordings tried", () => {
  assert.ok(schoolNames("Pennsylvania Polytechnic State University, Erie").slice(0, 3).includes("Penn Poly State University"), "the polytechnic's short name comes early");
});
