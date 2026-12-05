# Ник, публичная страница, превью ссылок, «Мой путь» (05.12.2026)

Миграции: `20261205130000_public_character.sql`, `20261205140000_og.sql`, `20261205150000_evolution_relics.sql`,
`20261205160000_evolution_aspect.sql`. Деплой и превью в мессенджерах — `deploy.md`.

## Ник (handle)

- `profiles.handle` — `^[a-z0-9_]{3,20}$`, без `_` в начале/конце и `__`, уникален; `handle_changed_at` — для кулдауна.
- `set_handle(p)` (authenticated): `INVALID_HANDLE`, `HANDLE_NOT_ALLOWED` (30 зарезервированных слов + бан-лист с
  транслитом), `HANDLE_COOLDOWN` (менять раз в 7 дней по `_now()`; первый раз — свободно; тот же ник — no-op), `HANDLE_TAKEN`.
- `suggest_handle()` — транслит имени персонажа + цифры, если занято.
- Клиент: `entities/public-character/model/handle.ts` (ошибки, нормализация, `publicCharacterUrl`).

## Публичная страница `/c/:handle`

- Включается в «Настройки → Приватность» (`PublicPageSettings`): переключатель `profiles.public_profile`
  (`GRANT UPDATE (public_profile)`), ник с подсказкой, ссылка «Скопировать / Поделиться». Без ника включение
  предлагает «Сохранить ник и открыть».
- Данные — только `get_public_character(p_handle)` (anon + authenticated), **ровно 16 полей**: `name, class, level,
tier, aspect, attributes, title {rank, skill_name, icon}, relics [{skill_name, icon, primary_attribute, tier}],
days_in_path, total_hours (часы навыков, округлены), skills_count, streak, division, seals, league_awards_count,
og_image_owner`. Нет: id, email, дат, текстов отчётов и планов, названий квестов, id навыков, часов по навыкам.
  Скрытая страница или неизвестный ник → null.
- UI (`pages/PublicCharacterPage`): `ShowcaseStage` (тот же «удар», что в витрине), дивизион и печати. Гость —
  «Создать своего персонажа»; игрок — «Открыть Dayforge»; владелец — «Это твоя страница» + «Настройки публичности».
  Кнопка «Мой путь» (владелец) / «Путь персонажа» (остальные). Null → «Персонаж скрыт или не найден».
- Из витрины (`/app/showcase`): «Мой путь» и «Ссылка на персонажа» (если страница включена).

## Превью ссылок (Open Graph)

- Бакет `og` (public, PNG ≤ 2 МБ): `<user_id>/character.png`, `<user_id>/invite.png`. Писать — только в свою папку
  и только эти два имени (политики storage.objects); политики SELECT для anon нет — содержимое бакета не
  перечисляется, файл читается только по точному URL.
- Рисует клиент (`features/og`): `OgImagesSync` на главной, через 2,5 с после загрузки, если картинок нет или
  изменилось показанное (хэш: имя, класс, уровень, тир, аспект, топ-реликвии, титул, `OG_LAYOUT_VERSION`) и прошло
  ≥ 24 ч. Две карточки 1200×630 (`OgCards`, html-to-image с Inter), upload (upsert, `cacheControl 600`),
  `set_og_meta(hash)` → `profiles.og_hash`, `og_updated_at`. Ошибки молча, повтор при следующем открытии.
- `og_image_owner` в `get_public_character` / `get_invite_preview` / `get_challenge_invite` — id владельца, только
  когда картинки уже есть (иначе null → `/og-default.png`).
- Cloudflare Pages middleware (`functions/`) вставляет og/twitter-теги — `deploy.md`.
- Dev: `/dev/og?class=&level=&name=&<атрибут>=&relics=` — карточки и «PNG» (третья — `og-default.png`).

## «Мой путь» — повтор эволюции

- Данные: `get_my_evolution()` (authenticated) и `get_public_evolution(p_handle)` (anon, при публичной странице) →
  `{ name, class, frames }`. Кадры строит `_evolution_keyframes` из `character_snapshots`: события `start`, `tier`
  («Новая форма»), `aspect`, `relic`, `level` (каждые 5), последний кадр без событий — «Сейчас». ≤ 12 кадров
  (первый, последний, все смены формы, остальное — самые свежие). Вместо дат — номер дня пути.
  - Реликвия — событие, только если тир навыка выше, чем в **любом** прошлом снимке (в снимке лишь топ-3, иначе
    вернувшаяся в топ реликвия была «новой» снова).
  - Аспект — событие, только если новое состояние держится и в следующем снимке (или снимок последний); сравнение
    с последним устойчивым аспектом. Однодневное мигание при равных атрибутах не попадает в кадры.
- Маршруты: `/app/path` (свой, из витрины) и `/c/:handle/path` (публичный; владелец видит «Мой путь»).
- `features/evolution`: `EvolutionReplay` — автопроигрывание 10–15 с (`frameDurationMs`: 1,25 с на кадр, растянуть
  до 10 с, не больше 15 с); аватар с кругом рун и сигилом на кадр; «День N», подпись события, уровень, реликвии
  кадра. Смена формы — вспышка, волна, частицы, тряска, вибрация (`shared/ui/impact`); остальное — fade 0,6 с.
  Точки таймлайна (ромб — смена формы) переключают кадр, «Повторить». Перед стартом грузятся ассеты всех тиров
  (≤ 4 с). Один кадр — «Твой путь только начинается» (чужой — «Путь только начинается»); снимков нет совсем —
  текущий персонаж, день = «дней в пути». Reduced motion — кадры сменяются без эффектов.
