import type { Field } from "../../shared/model";

// A code the site sends to prove a person is applying (Greenhouse, after a
// Submit its captcha doubts: "A verification code was sent to … enter the
// 8-character code", eight boxes labelled "Security code" and
// security-input-1…7) is the applicant's to type from their email: boxes
// like these are no new question, and a refill for them started a whole
// fill on a form the applicant had just submitted. "One-time" only beside a
// code or password: an ordinary question naming it ("Would you accept a
// one-time relocation allowance?") is a new question like any other
// (fixer-review #55).
const humanCheck = /security code|verification code|one.?time (pass)?code|one.?time password|\botp\b|passcode|captcha|^security-input-\d+$/i;
export const humanCheckField = (field: Pick<Field, "id" | "label">) => humanCheck.test(field.label) || humanCheck.test(field.id);

// The fields to fill again once the applicant stops: required ones the page
// drew after the fill, and values the fill wrote that the site emptied.
export function freshFieldKey(fields: Field[], known: Set<string>, siteCleared: (field: Field) => boolean): { key: string; cleared: string[] } {
  if (!known.size) return { key: "", cleared: [] };
  const empty = fields.filter((f) => !f.value && !f.protected && !humanCheckField(f));
  const cleared = empty.filter(siteCleared).map((f) => f.id);
  const key = empty.filter((f) => (!known.has(f.id) && f.required) || cleared.includes(f.id)).map((f) => f.id).sort().join("|");
  return { key, cleared };
}
