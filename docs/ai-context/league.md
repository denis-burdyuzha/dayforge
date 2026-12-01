# Недельная лига и недельный обзор

Статус: план (этап 0, 01.12.2026). Будет дополнен по ходу реализации.

## Что уже есть (изучено)

### Квесты, план, «заранее»

- `quests`: `status` ∈ `pending | completed` (CHECK из initial_schema), длительность — `duration_minutes` (план) и
  `hours` (факт; `apply_day_report` перезаписывает `hours` при зачёте). Дата квеста — `daily_plans.date` (дата
  пользователя). `scheduled_at` — момент постановки/последнего переноса (`update_quest` двигает при смене даты или
  времени начала); `planned_at` не меняется и не используется.
- `quest_counts_for_league(quest_id)` (20261129130000, внутренняя, без GRANT): по `scheduled_at` в часовом поясе
  владельца (`profiles.timezone`, неизвестный → UTC): поставлен до начала дня (date + `day_start_time`) → да; со
  временем начала — не позже чем за час; без времени — до 14:00 даты. Квесты, созданные AI-разбором отчёта
  (`source = 'ai_report'`), получают `scheduled_at = now()` в момент отчёта → в очки не идут (это и нужно).

### Отчёт, серия, «сегодня»

- `daily_reports (character_id, date, content)`, уникальность (character_id, date). Пишут `save_daily_report` и
  триггер `_day_report_applied` (после `apply_day_report`). На вставку — триггер снапшота.
- Отчёт и отметки — только за сегодня и вчера пользователя (`_assert_date_editable`). Значит, воскресенье можно
  закрыть до вторника ~04:00 пользователя → итоги лиги во вторник 06:00 Кишинёва не отрезают поздние отчёты (для
  поясов восточнее Кишинёва на 2+ часа край может отрезаться — бета в Молдове, принято).
- `_user_today(user, now)` — дата пользователя; `_streak_info(character, now)` → `current`, `longest`, `week`, …
  Для тай-брейка лиги берётся `current` на момент финализации.

### XP и реликвии

- `xp_transactions (character_id, amount, reason, skill_id, created_at)` — даты пользователя нет, ссылки на квест
  тоже. XP недели обзора = сумма транзакций, у которых дата пользователя момента записи
  (`_user_today(user, created_at)`) попадает в пн–вс. Зачёт «за вчера» в понедельник утром попадёт в новую неделю —
  расхождение ≤ 1 дня, принято.
- `skill_relics.earned_date` — дата пользователя зачёта (дата плана квеста) → новые реликвии недели =
  `earned_date` в пн–вс. Новые навыки — `character_skills.created_at` → дата пользователя.

### pg_cron

`select * from pg_available_extensions where name = 'pg_cron'` на проекте: доступен **1.6.4**, не установлен.
В PGlite расширения нет → миграция включает его и регистрирует задачи только если оно доступно (блок `DO`), тесты
вызывают функции напрямую.

### Клиент

- Вкладка «Друзья»: `widgets/bottom-navigation` (5 пунктов, lucide), маршруты `/app/friends`, `/app/friends/:userId`
  (`app/router/router.tsx`), `features/friends` (FriendsPage = InviteCard + список FriendRow; FriendProfilePage с
  RelicRow и StreakWeek). Данные друзей — только RPC (`_friend_card`).
- Награды: `features/rewards` — очередь `useRewardQueue` (уровень, затем реликвии) и `RewardOverlay` (полноэкранный
  диалог, `ImpactLayer` + `shakeElement` + `impactVibrate`, reduced motion → мягкое появление). Используется на
  страницах плана, календаря, отчёта.
- Ударные эффекты: `shared/ui/impact` — `ImpactLayer` (canvas: `flash`, `burst`, `shockwave`), `shakeElement` /
  `useScreenShake`, `SLAM_IN` / `SLAM_IN_TRANSITION`, `impactVibrate` (только после жеста), `prefersReducedMotion`.
- Главная: `RelicRow` (топ-3 реликвии) + `StreakBlock`; рядом встанет метка знаков «🏆 ×N».

## Правила лиги

- Неделя — пн 00:00 → вс 24:00 по `Europe/Chisinau`: `_league_week_start(ts)` = понедельник этой недели в Кишинёве.
  Очки дня считаются по **датам пользователя** этой недели (пн–вс), т. е. по `daily_plans.date` / `daily_reports.date`.
- Очки дня `_league_day_points(character, date)`: отчёт +5; план до +10 =
  round(10 × min(1, выполнено/eligible) × min(1, eligible/120)), где eligible — минуты квестов с
  `quest_counts_for_league` и длительностью (`duration_minutes`, иначе `hours × 60`); итог ≤ 15.
- Группы: пока в неделе < 30 участников — одна общая группа (division 1); от 30 — по (дивизион, новичок < 14 дней),
  группа ≤ 30, выбирается наименее заполненная. Распределение: cron в понедельник + лениво (зачёт квеста, отчёт,
  `get_my_league`). Сериализация — `pg_advisory_xact_lock` на неделю.
- Итоги (вторник 06:00 Кишинёва, за прошлую неделю): ранг по очкам → дольше серия → раньше последний отчёт недели →
  user_id. Группа ≥ 10: топ-5 с очками > 0 — вверх, последние 5 — вниз; меньше — все остаются. Места 1–3 с очками
  > 0 — знак победителя. Идемпотентно (группа с проставленными рангами не пересчитывается).
- Дивизионы: 1 Бронза, 2 Серебро, 3 Золото, 4 Платина, 5 Мифический (`profiles.league_division`).

## Расписание cron (UTC)

Кишинёв: зима UTC+2, лето UTC+3. По две записи на событие, функция-обёртка проверяет местный день и час:

| Событие         | Местное время | Зима (UTC) | Лето (UTC) | cron (UTC)                 |
| --------------- | ------------- | ---------- | ---------- | -------------------------- |
| Открытие недели | пн 00:05      | вс 22:05   | вс 21:05   | `5 21 * * 0`, `5 22 * * 0` |
| Итоги прошлой   | вт 06:00      | вт 04:00   | вт 03:00   | `0 3 * * 2`, `0 4 * * 2`   |

Лишний запуск (не тот местный час) ничего не делает.

## Схема (этап 2)

- `profiles.league_division smallint not null default 1` (1–5), клиент не может менять (UPDATE профиля — только
  перечисленные колонки).
- `league_groups(id, week_start, division, is_newcomer, is_shadow, created_at)` — клиенту ничего.
- `league_memberships(group_id, user_id, week_start, joined_at, final_points, final_rank, result, result_seen,
old_division, new_division)`, unique (user_id, week_start) — клиент читает свои.
- `league_awards(user_id, week_start, place 1–3, created_at)` — клиент читает свои.
- `league_reports(reporter_id, reported_user_id, week_start, reason ≤ 200, created_at)` — клиенту ничего.

## RPC

`get_my_league`, `get_my_league_result`, `mark_league_result_seen`, `get_my_awards`, `report_league_member`
(ошибки NOT_IN_GROUP, RATE_LIMIT, ALREADY_REPORTED), `get_week_review`, `get_week_review_list`. Данные других
участников — только поля из ТЗ (имя, класс, уровень, тир, аспект, 7 атрибутов, очки, ранг, серия, друг ли).

## Клиент (этапы 3–4)

- Вкладка «Лига» (Trophy) с переключателем «Лига | Друзья»; маршрут `/app/friends` остаётся (ссылки-приглашения и
  профили друзей не ломаются), раздел — query `?tab=friends`.
- Экран результата недели → затем недельный обзор («Твоя неделя», localStorage по week_start); архив — настройки →
  «История» → «Недельные обзоры».
- Иконка Trophy у квеста: клиентская копия `quest_counts_for_league` (`entities/daily-plan/model/leagueEligibility.ts`)
  с тестом на совпадение с SQL.
