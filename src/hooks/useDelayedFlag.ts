/** True once `value` has held true for `delayMs`, false again as soon as it clears. */

import { useEffect, useState } from "react";

export function useDelayedFlag(value: boolean, delayMs: number): boolean {
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    if (!value) {
      setDelayed(false);
      return;
    }
    const id = window.setTimeout(() => setDelayed(true), delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);
  return delayed;
}
