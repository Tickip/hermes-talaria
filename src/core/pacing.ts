/**
 * How often to double-check a running turn that has gone quiet.
 *
 * Real updates (text, tools, questions) are pushed by Hermes the moment they
 * happen; these checks only catch updates that went missing. The longer a turn
 * has been silent (a long build, a multi-hour job), the less likely a check is
 * to find anything, so they space out. Opening the app or the chat still checks
 * at once, and Hermes's 10-second chat list still notices a finished turn.
 */
export function silentCheckInterval(silentMs: number): number {
  if (silentMs < 60_000) return 10_000 // first minute: every 10 s
  if (silentMs < 5 * 60_000) return 30_000 // up to 5 min: every 30 s
  if (silentMs < 15 * 60_000) return 60_000 // up to 15 min: every minute
  return 120_000 // after that: every 2 minutes
}
