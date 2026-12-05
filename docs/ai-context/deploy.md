# Деплой на Cloudflare Pages и превью ссылок

Пошагово для владельца. Код: `functions/_middleware.ts` (вход Pages Functions) → `functions/_shared/ogMeta.ts`
(логика, тест `ogMeta.test.ts`), `public/og-default.png`, картинки `og/<user_id>/character.png|invite.png`
(рисует клиент: `src/features/og/`, миграция `20261205140000_og.sql`).

## 1. Проект Pages

1. Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git** → репозиторий DayForge.
2. Production branch: `main`. Framework preset: **None** (или Vite).
3. Build command: `npm run build`. Build output directory: `dist`. Root directory: пусто.
4. Node: переменная `NODE_VERSION` = `20.19.3` (Vite 8 требует ≥ 20.19; можно `22`).
5. Каталог `functions/` в корне подхватывается автоматически — ничего включать не нужно.

## 2. Переменные окружения

Settings → **Variables and Secrets**, для Production и Preview:

| Переменная               | Значение                    | Для чего                                                     |
| ------------------------ | --------------------------- | ------------------------------------------------------------ |
| `VITE_SUPABASE_URL`      | `https://<ref>.supabase.co` | клиент (встраивается при сборке)                             |
| `VITE_SUPABASE_ANON_KEY` | anon key                    | клиент                                                       |
| `VITE_APP_NAME`          | `Dayforge`                  | клиент — **обязательна**, без неё `env.ts` падает при старте |
| `VITE_APP_ENV`           | `production`                | клиент — **обязательна**                                     |
| `SUPABASE_URL`           | тот же URL                  | middleware (во время запроса)                                |
| `SUPABASE_ANON_KEY`      | тот же anon key             | middleware                                                   |

`service_role` сюда не класть никогда. Middleware ходит в Supabase только с anon key (заголовок `apikey`)
и вызывает три публичных RPC: `get_public_character`, `get_invite_preview`, `get_challenge_invite`.
После изменения переменных — **Retry deployment** (VITE_* встраиваются только при сборке).

## 3. SPA-маршруты

Файл `_redirects` не нужен: если в сборке нет `404.html`, Pages сам отдаёт `index.html` на любой неизвестный путь
(SPA-режим). Правило `/* /index.html 200` Pages считает циклом — не добавлять.
Проверка после деплоя: открыть `https://<проект>.pages.dev/app/settings` напрямую — должно открыться приложение.

## 4. Supabase Auth

Supabase Dashboard → **Authentication** → **URL Configuration**:

- **Site URL**: основной адрес (свой домен, если есть, иначе `https://<проект>.pages.dev`).
- **Redirect URLs** (добавить все):
  - `https://<проект>.pages.dev/auth/callback`
  - `https://*.<проект>.pages.dev/auth/callback` — превью-деплои веток;
  - `https://<свой-домен>/auth/callback` — если подключён домен;
  - `http://localhost:5173/auth/callback` — оставить для разработки.

Клиент шлёт `redirectTo = <origin>/auth/callback` (LoginPage, онбординг).

## 5. Свой домен (по желанию)

Pages → **Custom domains** → Set up a domain → следовать мастеру (DNS в Cloudflare — запись создастся сама).
Затем обновить Site URL и Redirect URLs в Supabase (п. 4).

## 6. Как работают превью

- `/c/:handle`, `/invite/:code`, `/challenge/:token` (только GET): middleware берёт `index.html` из ассетов,
  вызывает RPC и вставляет в `<head>` `og:title/description/image/url/type`, `twitter:card=summary_large_image`,
  меняет `<title>`. Ответ кэшируется на краю на 10 минут (`caches.default` + `Cache-Control: max-age=600`).
- Остальные пути — без изменений (`context.next()`).
- Картинка: персонаж — `character.png` владельца; приглашение и вызов — `invite.png` создателя; если картинок ещё
  нет (`og_image_owner = null`), страница скрыта или RPC не ответил — `/og-default.png`.
- Картинки обновляет сам клиент: при открытии главной, если изменилось показанное (хэш) и прошло ≥ 24 ч,
  или картинок нет. Значит, превью появится после первого захода пользователя на главную после деплоя.
- Тексты: персонаж «{Имя} — {Класс}, {N} уровень» / «{титул}. {N} дней в пути в Dayforge»;
  приглашение «{Имя} зовёт тебя в Dayforge» / «Пиши план и итоги дня обычным текстом — …»;
  вызов «{Имя} бросает тебе вызов» / условия.

## 7. Проверка превью

1. `curl -s https://<проект>.pages.dev/c/<ник> | grep og:` — теги на месте; `/app` — тегов нет.
2. Telegram → «Избранное» → отправить ссылку `/c/<ник>` (и `/invite/<код>`): карточка с картинкой.
3. Telegram кэширует превью: после изменений — написать боту **@WebpageBot** ссылку, он сбросит кэш
   (ещё учитывать наш кэш 10 минут на краю и `cacheControl 600` у картинок в бакете).
4. Публичный URL картинки: `https://<ref>.supabase.co/storage/v1/object/public/og/<user_id>/character.png`.

## Локально

`npm test` гоняет `functions/_shared/ogMeta.test.ts` (маршруты, RPC с `apikey`, теги, экранирование, кэш, фолбэки)
с поддельными fetch и HTMLRewriter. Живой прогон на Workers (`wrangler pages dev dist`) не делался — wrangler
не в зависимостях.
