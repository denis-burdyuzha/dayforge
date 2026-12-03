/** The service-role client of the simulator (Node only — never imported by the app). */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { loadSimEnv } from "./env";

let client: SupabaseClient | null = null;

export function sim(): SupabaseClient {
  if (!client) {
    const env = loadSimEnv();
    client = createClient(env.url, env.serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      // realtime is not used; Node 20 has no WebSocket — a dummy transport keeps the constructor happy
      realtime: { transport: class {} as never },
    });
  }
  return client;
}

/** An RPC; errors become Error(code / message) — never with request details */
export async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await sim().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

/** A real game action of `userId` at the moment `at` (ISO) — sim_act_as */
export function actAs<T = Record<string, unknown>>(
  userId: string,
  action: string,
  payload: Record<string, unknown>,
  at: string,
): Promise<T> {
  return rpc<T>("sim_act_as", {
    p_user_id: userId,
    p_action: action,
    p_payload: payload,
    p_at: at,
  });
}

/** Runs `fn` over `items`, at most `limit` at a time */
export async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]!;
      await fn(item);
    }
  });
  await Promise.all(workers);
}
