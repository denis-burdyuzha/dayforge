/**
 * Simulator environment. Process variables first (CI: VITE_SUPABASE_URL or SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 * SIM_ALLOWED), else the project URL from .env.local and the service role key / permission flag from .env.sim.local
 * (git-ignored). The key is never printed. Without SIM_ALLOWED=true every
 * script stops at once.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function readEnvFile(name: string): Record<string, string> {
  const file = path.join(root, name);
  if (!existsSync(file)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
  }
  return out;
}

export interface SimEnv {
  url: string;
  serviceKey: string;
}

export function loadSimEnv(): SimEnv {
  const local = readEnvFile(".env.local");
  const sim = readEnvFile(".env.sim.local");
  const allowed = process.env.SIM_ALLOWED ?? sim.SIM_ALLOWED;
  if (allowed !== "true") {
    console.error("Симулятор запрещён: нужен SIM_ALLOWED=true (в .env.sim.local или окружении).");
    process.exit(1);
  }
  // CI (the autopilot) has no env files: process variables; SUPABASE_URL is accepted too
  const url = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL ?? local.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? sim.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    console.error(
      "Нет VITE_SUPABASE_URL (.env.local) или SUPABASE_SERVICE_ROLE_KEY (.env.sim.local).",
    );
    process.exit(1);
  }
  return { url, serviceKey };
}
