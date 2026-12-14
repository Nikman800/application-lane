import type { OwnWrite, Profile } from "../../shared/model";
import { sameAnswer } from "../../shared/answers";
import { canonicalValues, savedAnswer } from "../../engine/values";

// A field a site-rule step wrote, as the page read it back after the step
// list ran (config-fill.ts).
export type StepWrite = { label: string; value: string };

// What a site rule's step wrote, for the card's Filled list: each field the
// page holds after the step, by its label and value, with the profile detail
// it came from only where the value agrees with it. The list once showed the
// profile's value for a step (fixer-review #52): a list that picked another
// option, or a profile changed since, showed a value the form never got, and
// a row section showed the profile's row count. A step with nothing read
// back says so instead of guessing.
export function siteRuleWrites(status: { key: string; writes?: StepWrite[] }, profile: Profile): OwnWrite[] {
  const step = status.key.replace(/_[234]$/, "").replace(/[_-]+/g, " ").trim().slice(0, 300);
  const writes = (status.writes || []).filter((write) => write && typeof write.label === "string" && typeof write.value === "string" && write.value.trim());
  if (!writes.length) return [{ label: step, value: "", source: "site-rule" }];
  const saved = savedAnswer(status.key, profile);
  const values = canonicalValues(status.key, profile);
  return writes.map((write) => {
    const basis = saved !== undefined && sameAnswer(write.value, saved) ? `Saved answer → ${saved.slice(0, 60)}`
      : values.some((value) => sameAnswer(write.value, value)) ? `Profile: ${step}`
      : `Step: ${step}`;
    return { label: write.label.slice(0, 300), value: write.value.replace(/\s+/g, " ").trim().slice(0, 120), source: "site-rule", basis };
  });
}
