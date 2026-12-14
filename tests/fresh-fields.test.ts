import { test } from "node:test";
import assert from "node:assert/strict";
import type { Field } from "../src/shared/model";
import { freshFieldKey } from "../src/extension/content/fresh";

const field = (id: string, label: string, extra: Partial<Field> = {}) =>
  ({ id, label, kind: "text", value: "", options: [], required: false, protected: false, ...extra }) as unknown as Field;

// Greenhouse, after a Submit its captcha doubts, draws eight boxes for the
// code it emailed: "Security code" (security-input-0) and security-input-1…7,
// as the live form's fields read. They are the applicant's to type, and a
// refill for them started a whole fill after they pressed Submit.
test("a site's emailed security code boxes drawn after Submit start no refill", () => {
  const known = new Set(["first_name", "email"]);
  const fields = [
    field("first_name", "First Name", { value: "Alex", required: true }),
    field("email", "Email", { value: "alex@example.com", required: true }),
    field("security-input-0", "Security code", { required: true }),
    ...[1, 2, 3, 4, 5, 6, 7].map((n) => field(`security-input-${n}`, `security-input-${n}`, { required: true })),
  ];
  assert.equal(freshFieldKey(fields, known, () => false).key, "", "security code boxes are not new questions to fill");
});

test("a required question drawn after the fill is still filled again", () => {
  const known = new Set(["first_name"]);
  const fields = [field("first_name", "First Name", { value: "Alex" }), field("q_auth", "Are you authorized to work in the United States?", { required: true })];
  assert.equal(freshFieldKey(fields, known, () => false).key, "q_auth");
});

// "One-time" alone hid any question naming it (fixer-review #55): only a
// one-time code or password is the applicant's to type.
test("an ordinary question naming 'one-time' is filled again; a one-time code is not", () => {
  const known = new Set(["first_name"]);
  const base = [field("first_name", "First Name", { value: "Alex" })];
  const relocation = field("q_reloc", "Would you accept a one-time relocation allowance?", { required: true });
  assert.equal(freshFieldKey([...base, relocation], known, () => false).key, "q_reloc");
  // A value the site cleared on such a question is refilled too.
  const cleared = field("q_bonus", "One-time signing bonus expectations", { required: false });
  assert.deepEqual(freshFieldKey([...base, { ...cleared }], new Set(["first_name", "q_bonus"]), (f) => f.id === "q_bonus").cleared, ["q_bonus"]);
  for (const label of ["One-time code", "Enter your one-time passcode", "One time password", "OTP"])
    assert.equal(freshFieldKey([...base, field("code", label, { required: true })], known, () => false).key, "", label);
});
