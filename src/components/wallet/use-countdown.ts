"use client";

/**
 * Sovereign Wallet — countdown helpers (Task 2-b).
 * A single ticking `now` per consumer; countdowns are derived (no setState-in-effect).
 */

import { useEffect, useState } from "react";

/** Ticking Date.now(), refreshed once per second while `active`. Cleans up on unmount. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

export interface Countdown {
  secondsLeft: number;
  totalSeconds: number | null;
  expired: boolean;
}

/** Derive a countdown from an ISO target vs. a capture time and the ticking `now`. */
export function countdownFrom(
  targetIso: string | null | undefined,
  startedAt: number,
  now: number,
): Countdown {
  if (!targetIso) return { secondsLeft: 0, totalSeconds: null, expired: false };
  const target = Date.parse(targetIso);
  if (!Number.isFinite(target)) return { secondsLeft: 0, totalSeconds: null, expired: false };
  const totalSeconds = Math.max(1, Math.round((target - startedAt) / 1000));
  const secondsLeft = Math.max(0, Math.round((target - now) / 1000));
  return { secondsLeft, totalSeconds, expired: secondsLeft <= 0 };
}
