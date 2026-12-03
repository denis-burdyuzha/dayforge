import { useEffect, useSyncExternalStore } from "react";

import { supabase } from "@/shared/api/supabase/client";

import { serverOffsetMs, setServerTime, subscribeServerClock } from "./serverClock";

const SYNC_EVERY_MS = 5 * 60_000;

async function syncOnce(): Promise<void> {
  const { data, error } = await supabase.rpc("get_server_now");
  if (!error && typeof data === "string") setServerTime(data);
}

/** Reads get_server_now() on start and every 5 minutes (signed-in app only) */
export function useServerClockSync(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    void syncOnce();
    const id = window.setInterval(() => void syncOnce(), SYNC_EVERY_MS);
    return () => window.clearInterval(id);
  }, [enabled]);
}

/** The current offset of the game clock (re-renders when a sync changes it) */
export function useServerOffset(): number {
  return useSyncExternalStore(subscribeServerClock, serverOffsetMs, serverOffsetMs);
}
