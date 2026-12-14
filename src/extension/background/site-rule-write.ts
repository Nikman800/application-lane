import type { OwnWrite, Profile } from "../../shared/model";
import { canonicalValues, savedAnswer } from "../../engine/values";

const rowSections: Record<string, (profile: Profile) => number> = {
  education: (profile) => profile.education.length,
  experience: (profile) => profile.work.length,
  references: (profile) => (profile.references || []).length,
};

// What a site rule's step wrote, for the card's Filled list: the step named
// in words ("first name"), the value it took from the profile, and which
// profile detail that was. A row section names how many profile rows it
// holds instead of one value.
export function siteRuleWrite(key: string, profile: Profile): OwnWrite {
  const label = key.replace(/_[234]$/, "").replace(/[_-]+/g, " ").trim().slice(0, 300);
  const rows = rowSections[key];
  if (rows) {
    const count = rows(profile);
    return { label, value: count ? `${count} ${count === 1 ? "entry" : "entries"}` : "", source: "site-rule", basis: `Profile: ${label}` };
  }
  const saved = savedAnswer(key, profile);
  const value = (canonicalValues(key, profile)[0] || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const basis = saved !== undefined ? `Saved answer → ${saved.slice(0, 60)}` : value ? `Profile: ${label}` : undefined;
  return { label, value, source: "site-rule", ...(basis ? { basis } : {}) };
}
