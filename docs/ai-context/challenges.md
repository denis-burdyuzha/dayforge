# Вызовы 1 на 1 и союзы

Статус: план (этап 0). Ветка `feature/challenges`. После реализации этот файл описывает правила и RPC.

## Что уже есть и переиспользуется

| Что                                                       | Где                                                                                                                                                                                              |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Очки дня лиги: `{ report 0/5, plan 0–10, total ≤ 15 }`    | `_league_day_points(character, date)` — `20261201130000_league_day_points.sql`                                                                                                                   |
| Нормализация имени навыка: lower, trim, схлопнуть пробелы | `_normalize_skill_name` — `20261126120000_ai_day_report.sql`; TS-копия `normalizeSkillName` в `_shared/ai/skills.ts`                                                                             |
| Синонимы навыка                                           | `character_skills.aliases text[]` — колонка есть, сопоставление по ней есть (`_resolve_event_skill`, `create_skill`), но её никто не заполняет; синонимы «англ / english» знает только AI-промпт |
| Друзья                                                    | `friendships(user_low, user_high, created_by)`, `_are_friends`, `add_friend_by_code` (лимиты 100 друзей, 20 добавлений в сутки), `_friend_card` (поля карточки) — `20261129170000_friends.sql`   |
| Публичное превью приглашения                              | `get_invite_preview(code)` (anon) → `{ name, class, level, tier }`                                                                                                                               |
| Отложенное приглашение                                    | `pendingFriendCode` в localStorage (`features/friends/model/friendCode.ts`); `useClaimPendingFriendCode` в `app/layouts/ProtectedLayout.tsx`; экран `/invite/:code` — `pages/InvitePage`         |
| «Сегодня» пользователя                                    | `_user_today(user, _now())` (часовой пояс + `day_start_time`)                                                                                                                                    |
| Время                                                     | только `_now()` (виртуальные часы симулятора)                                                                                                                                                    |
| Cron лиги                                                 | `_league_cron_open/_finalize`: проверка местного часа по реальному `now()`, при виртуальном времени — выход (-2)                                                                                 |
| Удар                                                      | `shared/ui/impact` (`ImpactLayer`, `impactVibrate`, `shakeElement`), пример — `features/rewards/ui/RewardOverlay.tsx`                                                                            |
| Очередь экранов недели                                    | `app/layouts/WeeklyGates.tsx`: итоги лиги → обзор недели                                                                                                                                         |
| Знаки побед                                               | `entities/league/ui/AwardsBadge.tsx` («🏆 ×N» + шторка)                                                                                                                                          |
| Шеринг                                                    | `shared/lib/shareContext.ts` (системный шеринг только на телефоне), `shared/lib/copyText.ts`; пример — `features/friends/model/useInvitePost.tsx`                                                |
| Вкладка «Лига»                                            | `pages/LeaguePage` (`?section=friends`)                                                                                                                                                          |
| Симулятор                                                 | `sim_act_as` (CASE по действиям) — `20261203140000_sim.sql`; `scripts/sim/cli.ts` (`phase()` утро/вечер, `finalize`, `time`)                                                                     |

## Решения

- **Навык в вызове и союзе.** Хранится ключ `_skill_key(name)`: `_normalize_skill_name`, ё→е, всё, кроме букв и
  цифр, — пробел. Если ключ есть в новой внутренней таблице `skill_aliases (alias → canonical)`, берётся canonical.
  Навык участника засчитывается, если ключ его имени или любого его `aliases` совпадает с ключом вызова. Исходное
  название для показа — `skill_label`.
- **Даты** — пользовательские у каждого участника. Старт — завтра по дате принявшего (вызов) или создателя (союз).
- **Конец** — когда у обоих (у всех присоединившихся) «сегодня» ≥ `end_date + 2`: «вчера» для `end_date` уже не
  редактируется, отметки за последний день больше не изменятся.
- **Печати** — `challenge_seals`: `duel_win` победителю вызова, `alliance` каждому участнику успешного союза. При
  ничьей печати нет.

## План

1. **БД, вызовы** (`challenges`, `challenge_seals`, `skill_aliases`):
   - RPC `create_challenge`, `accept_challenge`, `decline_challenge`, `cancel_challenge`, `get_my_challenges`,
     `get_challenge_invite` (anon), `mark_challenge_result_seen`, `create_rematch`, `get_my_seals`;
   - `_challenges_finalize_due`, cron 05:30 Кишинёва.
2. **БД, союзы** (`alliances`, `alliance_members`):
   - RPC `create_alliance`, `join_alliance`, `decline_alliance`, `leave_alliance`, `get_my_alliances`,
     `mark_alliance_result_seen`;
   - `_alliances_finalize_due` (та же cron-задача).
3. **Интерфейс:**
   - раздел «Вызовы» на вкладке «Лига» и точка внимания;
   - шторки «Бросить вызов» и «Собрать союз»;
   - экраны вызова и союза;
   - публичный `/challenge/:token` + `pendingChallengeToken`;
   - итоги в очереди «лига → вызовы/союзы → обзор»;
   - печати в знаках.
4. **Симулятор:**
   - `sim:befriend`, `sim:challenge`;
   - боты принимают вызовы и вступают в союзы вечером;
   - `sim:finalize` / `sim:time` финализируют вызовы.
5. Применение, живая проверка, документация.

## Доступ

Таблицы читаются только участниками, писать можно только через RPC. Данные соперника и участников отдаются только
полями `_challenge_card`: `user_id`, `name`, `class`, `level`, `tier`, `aspect`, `attributes`, а также цифрами метрики
по дням. Тексты отчётов и планов, названия квестов и состояние дня не отдаются.
