# Реликвии навыков и витрина персонажа

## Как устроено сейчас (изучено 28.11.2026, до изменений)

- **Начисление.** `_complete_quest_core(character, quest, skill)` (последняя версия —
  `20261127150000_character_snapshots.sql`): берёт дату плана квеста (`daily_plans.date`), ставит квесту
  `completed`, считает эффекты `calculate_quest_effects`, пишет XP / уровень / `xp_transactions`, затем обновляет навык:
  `total_hours += hours`, `total_xp`, `last_practiced_at = now()`; в конце — снимок персонажа на дату плана.
  Возвращает `{ success, xpAwarded, oldLevel, newLevel, nextLevelThreshold, attributeGained, skillXpGained, skillLevel }`.
- **Обёртки.** `complete_quest` (последняя — `20261130120000_editable_dates.sql`) — проверки + ядро, результат ядра
  как есть. `apply_day_report` (там же) вызывает ядро на каждое событие и складывает итог: те же ключи + `leveledUp`,
  `reportDate`, `totalHours`, `events[]`, `newSkills[]`; хранит результат в `day_report_applications.result`.
- **Клиент.** `complete_quest` → `features/quest-completion` (окно отмены 5 с, `useDeferredQuestCompletion`;
  отложенные отметки — `pendingStore`) → `handleCompleted` в `CalendarPage` и `DailyPlanPage`: тост «+N XP …» и
  `LevelUp`, если `newLevel > oldLevel`. Досылка при следующем запуске (`useResendPendingCompletions`) ни тоста, ни
  LevelUp не показывает. `apply_day_report` → `DailyReportPage.handleApplied → finishDay` → `LevelUp` и
  `DayCompletionView`.
- **LevelUp** (`shared/ui/LevelUp`): полноэкранный оверлей `{ level, title?, onComplete? }`, закрывается нажатием или
  сам через 2,5 с. Рендерится по месту в трёх страницах (своё состояние в каждой).
- **Композиция героя на главной** (`pages/HomePage/HomePage.tsx`): `AttributeRuneRing` (руны по кругу, `showAspectSigil`
  — сигил аспекта 0,78 × размера за аватаром) → внутри `ModularAvatar lg` → имя → `SkillTitlePlate` → класс →
  серия → XP. Карточки навыков — `SkillCard({ skill, attributeValues })` (`entities/character/ui/SkillBadge`).
- **Друзья.** `_friend_card` (`20261129170000_friends.sql`): user_id, name, class, level, tier, aspect, attributes,
  title_skill, streak, today_done, summary — реликвий нет. `character_snapshots.relics jsonb '[]'` — поле есть,
  всегда пустое.
- **Библиотеки.** Снимка DOM в картинку нет (`html-to-image`, `html2canvas` не установлены); framer-motion 13 есть.
  Шрифт: токен `Inter, ui-sans-serif, system-ui…`, но Inter нигде не подключён — фактически системный.

## План

1. **БД:** `skill_relics` (character_id, skill_id, tier 1–4, earned_at, earned_date; PK skill_id+tier; чтение своих).
   Пороги часов 10 / 50 / 150 / 500 — `_relic_tier_for_hours` (+ клиентская копия с тестом сверки). Выдача в ядре
   после обновления часов; `new_relics` в результате `complete_quest` / `apply_day_report`. Разовая выдача существующим
   навыкам. `_top_relics` (≤ 3) → снимок и карточка друга. RPC `get_my_relics`.
2. **UI реликвий:** SVG-кристалл (бронза / серебро / золото / мифическая), ряд у персонажа, оверлей «Получена
   реликвия» после LevelUp (очередь), реликвия и прогресс в карточках навыков, реликвии у друзей.
3. **Шрифт:** Inter локально (`@fontsource-variable/inter`) — приложение и картинка одним шрифтом.
4. **Витрина** `/app/showcase`: полноэкранная, фон цвета аспекта, анимация появления ~3 с, цифры с русскими
   склонениями.
5. **Картинка 1080×1920** через `html-to-image`, Web Share с файлом или скачивание.
