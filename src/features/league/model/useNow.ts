import { useEffect, useMemo, useState } from "react";

import { useServerOffset } from "@/shared/lib/useServerClock";

/** The game clock (serverNow) that re-renders the caller every `intervalMs` and when the clock is re-synced */
export function useNow(intervalMs = 30_000): Date {
  const offset = useServerOffset();
  const [deviceNow, setDeviceNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setDeviceNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return useMemo(() => new Date(deviceNow + offset), [deviceNow, offset]);
}
