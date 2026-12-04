/* eslint-disable no-console -- a command-line tool: its output is the console */
/**
 * npm run sim:cleanup-future [-- --confirm] — the one-off cleanup after a live check with the virtual time in the
 * future (docs/ai-context/simulator.md). Without --confirm prints the plan only (counts per table). With it:
 * sim_cleanup_future(true) in one transaction (owner-test reset, later league weeks, the current week un-finalized,
 * future challenges/alliances, divisions), then the bot auth users are deleted through the admin API (their game
 * data cascades) and the plan is printed once more as the check. Only with SIM_ALLOWED=true and the virtual time off.
 */
import { pool, rpc, sim } from "./client";

interface Plan {
  now: string;
  current_week: string;
  bots: Record<string, number>;
  owner: Record<string, number> | null;
  others: Record<string, number | string[]>;
  league_groups_future: number;
  challenges_future: number;
  alliances_future: number;
  real_future: { user_id: string; name: string | null; [k: string]: unknown }[];
  divisions: { user_id: string; name: string | null; before: number; after: number }[];
  executed: boolean;
  bot_ids?: string[];
}

const short = (id: string) => id.slice(0, 8);

function table(title: string, rows: Record<string, unknown> | null) {
  console.log(`\n${title}`);
  if (!rows) {
    console.log("  — нет");
    return;
  }
  for (const [k, v] of Object.entries(rows)) {
    const value = Array.isArray(v) ? (v.length ? v.map(String).map(short).join(", ") : "—") : v;
    console.log(`  ${k.padEnd(26)} ${String(value)}`);
  }
}

function print(plan: Plan) {
  console.log(`Сейчас ${plan.now}, текущая неделя лиги с ${plan.current_week}.`);
  table("Боты (удаляются целиком, данные — каскадом):", plan.bots);
  table("owner-test (игровые данные удаляются, аккаунт и персонаж остаются):", plan.owner);
  table("Остальные пользователи — лига:", plan.others);
  console.log(`\nГруппы лиги будущих недель: ${plan.league_groups_future}`);
  console.log(`Вызовы из будущего (не боты/owner-test): ${plan.challenges_future}`);
  console.log(`Союзы из будущего (не боты/owner-test): ${plan.alliances_future}`);
  console.log("\nБудущие данные остальных (НЕ удаляются, только список):");
  if (plan.real_future.length === 0) console.log("  — нет");
  for (const r of plan.real_future) {
    const { user_id, name, ...counts } = r;
    console.log(`  ${short(user_id)} ${name ?? ""}: ${JSON.stringify(counts)}`);
  }
  console.log("\nДивизионы для восстановления:");
  if (plan.divisions.length === 0) console.log("  — нет расхождений");
  for (const d of plan.divisions) {
    console.log(`  ${short(d.user_id)} ${d.name ?? ""}: ${d.before} → ${d.after}`);
  }
}

async function main() {
  const confirm = process.argv.includes("--confirm");
  let plan: Plan;
  try {
    plan = await rpc<Plan>("sim_cleanup_future", { p_execute: false });
  } catch (err) {
    const message = (err as Error).message;
    if (message.includes("SIM_VIRTUAL_TIME_ON")) {
      console.error("Виртуальное время включено. Сначала npm run sim:time -- --real.");
    } else console.error(message);
    process.exit(1);
  }
  print(plan);
  if (!confirm) {
    console.log("\nЭто план. Выполнить: npm run sim:cleanup-future -- --confirm");
    return;
  }

  const done = await rpc<Plan>("sim_cleanup_future", { p_execute: true });
  const ids = done.bot_ids ?? [];
  await pool(ids, 5, async (id) => {
    const { error } = await sim().auth.admin.deleteUser(id);
    if (error) throw new Error(`deleteUser: ${error.message}`);
  });
  console.log(`\nВыполнено. Удалено ботов: ${ids.length}.`);
  console.log("\n── Проверка после очистки ──");
  print(await rpc<Plan>("sim_cleanup_future", { p_execute: false }));
}

main().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(1);
});
