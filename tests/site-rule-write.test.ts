import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyProfile } from "../src/shared/model";
import { siteRuleWrite } from "../src/extension/background/site-rule-write";

// The card's Filled list read "first name · Site rule" for a site rule's
// write, naming neither the value nor where it came from (the applicant,
// 2026-12-14).
test("a site rule's write names the value it wrote and the profile detail it came from", () => {
  const profile = { ...emptyProfile, firstName: "Alex", lastName: "Rivera", email: "alex@example.com" };
  assert.deepEqual(siteRuleWrite("first_name", profile), { label: "first name", value: "Alex", source: "site-rule", basis: "Profile: first name" }, "the first name write names Alex and the profile's first name");
  assert.equal(siteRuleWrite("email", profile).value, "alex@example.com");
  const schooled = { ...profile, education: [{ school: "Penn State", title: "BS Computer Science" }, { school: "Virginia Tech", title: "MS" }] } as unknown as typeof profile;
  assert.deepEqual(siteRuleWrite("education", schooled), { label: "education", value: "2 entries", source: "site-rule", basis: "Profile: education" });
});
