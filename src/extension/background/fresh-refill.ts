// Part of the extension's service worker (background.ts): whether the page's
// newly drawn or site-cleared fields start a refill of their own.
import type { Application } from "../../shared/model";

// Only after a fill finished, on an application waiting for the applicant
// (or Ready, for a value the site cleared), and never while the fixer has
// the form: its hand corrections drew dependent lists (Country, then State,
// then School) and each started a fill that wrote into the rows being
// corrected, so a seven-minute correction kept stopping to wait it out
// (fixer-review #54, 2026-12-14). What is still empty when the form is handed
// back is listed for the applicant.
export function freshRefill(
  app: Pick<Application, "status" | "note" | "explicitFill" | "attempts">,
  cleared: boolean,
  repairState: string | undefined,
): boolean {
  if (repairState === "being-fixed") return false;
  const waiting = app.status === "awaiting-user" || (app.status === "paused" && Boolean(app.note?.startsWith("You interacted with this application"))) ||
    (app.status === "ready" && cleared);
  return waiting && !app.explicitFill && app.attempts.some((attempt) => attempt.completedAt);
}
