import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyProfile, profileSchema } from "../src/shared/model";
import { siteRuleWrites } from "../src/extension/background/site-rule-write";
import { answerBasis } from "../src/shared/matching";

const profile = { ...emptyProfile, firstName: "Alex", lastName: "Rivera", email: "alex@example.com", country: "United States" };

// The card's Filled list showed the profile's value for a site rule's step,
// not what the page took (fixer-review #52): a list that picked another
// option, or a profile changed since, showed a value the form never got, and
// a row section showed the profile's row count.
test("a site rule's writes are the values the page read back, with the profile detail only where it agrees", () => {
  assert.deepEqual(siteRuleWrites({ key: "first_name", writes: [{ label: "First Name", value: "Alex" }] }, profile),
    [{ label: "First Name", value: "Alex", source: "site-rule", basis: "Profile: first name" }]);
  // The site's list took another option than the profile's: shown as written, not as the profile's.
  assert.deepEqual(siteRuleWrites({ key: "country", writes: [{ label: "Country", value: "Canada" }] }, profile),
    [{ label: "Country", value: "Canada", source: "site-rule", basis: "Step: country" }]);
  assert.equal(siteRuleWrites({ key: "country", writes: [{ label: "Country", value: "United States of America" }] }, profile)[0].basis, "Profile: country");
  // A step that wrote several fields lists each.
  const rows = siteRuleWrites({ key: "education", writes: [{ label: "School", value: "Penn State" }, { label: "Degree", value: "BS" }] }, profile);
  assert.deepEqual(rows.map((row) => [row.label, row.value]), [["School", "Penn State"], ["Degree", "BS"]]);
  // Nothing read back: no value made up from the profile.
  assert.deepEqual(siteRuleWrites({ key: "first_name" }, profile), [{ label: "first name", value: "", source: "site-rule" }]);
  assert.deepEqual(siteRuleWrites({ key: "education" }, profile), [{ label: "education", value: "", source: "site-rule" }]);
});

test("a saved answer is named as the basis only when the value written agrees with it", () => {
  const saved = profileSchema.parse({ ...profile, answers: [{ question: "Will you require sponsorship?", answer: "No" }] });
  assert.match(answerBasis({ label: "Will you require sponsorship?" }, "No", saved) || "", /^Saved answer: .* → No$/);
  // An older Yes is not "Saved answer → No".
  assert.doesNotMatch(answerBasis({ label: "Will you require sponsorship?" }, "Yes", saved) || "", /Saved answer/);
});
