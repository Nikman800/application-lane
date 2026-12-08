// Whether the applicant has a report open (the side panel says so every few
// seconds while its dialog is up): a reload then closes it, and what they were
// writing is gone (several times).
export const REPORT_OPEN_MS = 20_000;
export function reportOpen(lastBeat: number | undefined, now: number): boolean {
  return Boolean(lastBeat) && now - (lastBeat as number) < REPORT_OPEN_MS;
}

// The update hold (lane ship): a new build reaches the extension only between
// fills, since a build swapped in under a running fill gives its page the new
// script while the worker stays on the old one, and the fill ends broken. The
// applicant fills almost without pause, so waiting for a quiet moment could
// take ten minutes. So the ship holds new fills back while the running ones
// finish. Every fill, the applicant's Fill this step included, waits in the
// queue for a slot first (queue.ts resume, then pump), so a held one only
// waits there and starts once the hold ends, on the new build if the
// extension reloaded meanwhile (queued is not busy to the reload):
//   drain  new fills wait, so the running ones finish;
//   lock   granted only when nothing fills: the hold then lasts at least
//          through the swap and the reload.
// Both end on their own, so a ship that died never leaves fills held.
export const DRAIN_MS = 3 * 60_000;
export const LOCK_MS = 30_000;
export type UpdateHold = { drainUntil?: number; lockedUntil?: number };
// Whether a fill may start now.
export function holdsFills(hold: UpdateHold | undefined, now: number): boolean {
  return Boolean(hold) && ((hold!.drainUntil ?? 0) > now || (hold!.lockedUntil ?? 0) > now);
}
// The next hold for a phase the ship asks for; the lock is refused (a reason)
// while anything fills or a report is open.
export function nextHold(
  hold: UpdateHold | undefined,
  phase: "drain" | "lock" | "release",
  now: number,
  blockers: { busy: string[]; reportBeat?: number },
): { hold: UpdateHold | undefined; refused?: string } {
  if (phase === "release") return { hold: undefined };
  if (phase === "drain") return { hold: { ...hold, drainUntil: now + DRAIN_MS } };
  if (reportOpen(blockers.reportBeat, now)) return { hold, refused: "Not locked: the applicant is writing a report. Try again when it is sent." };
  if (blockers.busy.length)
    return { hold, refused: `Not locked: ${blockers.busy.slice(0, 3).join(", ")} ${blockers.busy.length === 1 ? "is" : "are"} being filled.` };
  return { hold: { ...hold, lockedUntil: now + LOCK_MS } };
}
