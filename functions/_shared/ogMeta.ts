/**
 * Link previews (Open Graph) for the Cloudflare Pages middleware — the pure part, unit-tested without Workers:
 * route matching, the public RPC call (anon key, apikey header only), the meta texts, the <head> markup.
 * No imports from src/ (no `@/` here, and the Pages bundle must stay small) — the few labels are copied.
 */

export type OgRoute =
  | { kind: "character"; handle: string }
  | { kind: "invite"; code: string }
  | { kind: "challenge"; token: string };

export interface OgEnv {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
}

export interface OgMeta {
  title: string;
  description: string;
  image: string;
  url: string;
  type: string;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

const HANDLE_RE = /^[a-z0-9_]{3,20}$/;
const CODE_RE = /^[A-Za-z0-9_-]{4,64}$/;

/** /c/:handle, /invite/:code, /challenge/:token (an optional trailing slash); anything else — null */
export function matchOgRoute(pathname: string): OgRoute | null {
  const m = /^\/(c|invite|challenge)\/([^/]+)\/?$/.exec(pathname);
  if (!m) return null;
  let value: string;
  try {
    value = decodeURIComponent(m[2] ?? "");
  } catch {
    return null;
  }
  if (m[1] === "c") {
    const handle = value.toLowerCase();
    return HANDLE_RE.test(handle) ? { kind: "character", handle } : null;
  }
  if (!CODE_RE.test(value)) return null;
  return m[1] === "invite" ? { kind: "invite", code: value } : { kind: "challenge", token: value };
}

const RPC: Record<OgRoute["kind"], { fn: string; arg: string }> = {
  character: { fn: "get_public_character", arg: "p_handle" },
  invite: { fn: "get_invite_preview", arg: "p_code" },
  challenge: { fn: "get_challenge_invite", arg: "p_token" },
};

const routeValue = (r: OgRoute) =>
  r.kind === "character" ? r.handle : r.kind === "invite" ? r.code : r.token;

/** The preview data from the public RPC, or null (not found, hidden, no env, network error, timeout) */
export async function fetchOgData(
  route: OgRoute,
  env: OgEnv,
  fetchFn: FetchFn,
  timeoutMs = 3000,
): Promise<Record<string, unknown> | null> {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return null;
  const { fn, arg } = RPC[route.kind];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(`${env.SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ [arg]: routeValue(route) }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const CLASS_LABELS: Record<string, string> = {
  warrior: "Воин",
  creator: "Создатель",
  explorer: "Исследователь",
  strategist: "Стратег",
  wanderer: "Странник",
};

/** 1 день, 3 дня, 7 дней (copy of entities/challenge daysWord) */
export function daysWord(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return `${n} день`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} дня`;
  return `${n} дней`;
}

/** Genitive of a one-word Russian skill name (copy of entities/challenge genitive) */
export function genitive(name: string): string {
  const w = name.trim();
  if (!/^[А-Яа-яЁё]+$/.test(w) || w.length < 3) return w;
  const lower = w.toLowerCase();
  const swap = (cut: number, add: string) => w.slice(0, w.length - cut) + add;
  if (/(ий|ый|ой)$/.test(lower)) return swap(2, "ого");
  if (/ая$/.test(lower)) return swap(2, "ой");
  if (/[гкхжчшщ]а$/.test(lower)) return swap(1, "и");
  if (/а$/.test(lower)) return swap(1, "ы");
  if (/я$/.test(lower)) return swap(1, "и");
  if (/ь$/.test(lower)) return swap(1, "и");
  if (/ие$/.test(lower)) return swap(1, "я");
  if (/[оеиуюэы]$/.test(lower)) return w;
  if (/й$/.test(lower)) return swap(1, "я");
  return w + "а";
}

/** «Кто больше часов «Английского» за 7 дней» (the challenge conditions) */
export function challengeCondition(metric: unknown, skill: unknown, days: unknown): string {
  const n = typeof days === "number" && days > 0 ? days : 7;
  const period = `за ${daysWord(n)}`;
  if (metric === "skill_hours") {
    const s = typeof skill === "string" ? skill : "";
    return `Кто больше часов «${genitive(s)}» ${period}`;
  }
  if (metric === "plan_days") return `Кто больше дней с выполненным планом ${period}`;
  return `Кто наберёт больше очков лиги ${period}`;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const DEFAULT_TITLE = "Dayforge — персонаж растёт от реальных дел";
const DEFAULT_DESCRIPTION =
  "Пиши план и итоги дня обычным текстом — персонаж растёт от реальных дел";
const INVITE_DESCRIPTION = DEFAULT_DESCRIPTION;

/** Public URL of a file in the og bucket */
export function ogImageUrl(supabaseUrl: string, ownerId: string, file: string): string {
  return `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/og/${encodeURIComponent(ownerId)}/${file}`;
}

/**
 * The texts and the image for one link. `data` null → the generic Dayforge preview with /og-default.png.
 * og:image — the owner's character.png (character) or the creator's invite.png (invite, challenge) once uploaded
 * (og_image_owner not null), else /og-default.png.
 */
export function buildOgMeta(
  route: OgRoute,
  data: Record<string, unknown> | null,
  pageUrl: string,
  env: OgEnv,
): OgMeta {
  const origin = new URL(pageUrl).origin;
  const fallbackImage = `${origin}/og-default.png`;
  const owner = data ? str(data.og_image_owner) : null;
  const image = (file: string) =>
    owner && env.SUPABASE_URL ? ogImageUrl(env.SUPABASE_URL, owner, file) : fallbackImage;
  const base = { url: pageUrl, image: fallbackImage, type: "website" };

  if (!data) return { ...base, title: DEFAULT_TITLE, description: DEFAULT_DESCRIPTION };

  if (route.kind === "character") {
    const name = str(data.name) ?? "Персонаж";
    const cls = CLASS_LABELS[String(data.class)] ?? null;
    const level = num(data.level) ?? 1;
    const days = num(data.days_in_path) ?? 1;
    const t = data.title as { rank?: unknown; skill_name?: unknown } | null | undefined;
    const rank = t ? str(t.rank) : null;
    const skill = t ? str(t.skill_name) : null;
    const title = rank && skill ? `${rank} · ${skill}` : null;
    return {
      ...base,
      type: "profile",
      image: image("character.png"),
      title: `${name} — ${cls ? `${cls}, ` : ""}${level} уровень`,
      description: `${title ? `${title}. ` : ""}${daysWord(days)} в пути в Dayforge`,
    };
  }

  if (route.kind === "invite") {
    const name = str(data.name) ?? "Друг";
    return {
      ...base,
      image: image("invite.png"),
      title: `${name} зовёт тебя в Dayforge`,
      description: INVITE_DESCRIPTION,
    };
  }

  const name = str(data.creator_name) ?? "Друг";
  return {
    ...base,
    image: image("invite.png"),
    title: `${name} бросает тебе вызов`,
    description: challengeCondition(data.metric, data.skill_name, data.duration_days),
  };
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** The tags appended to <head> */
export function ogHeadHtml(meta: OgMeta): string {
  const tags: [string, string, string][] = [
    ["property", "og:site_name", "Dayforge"],
    ["property", "og:title", meta.title],
    ["property", "og:description", meta.description],
    ["property", "og:image", meta.image],
    ["property", "og:image:width", "1200"],
    ["property", "og:image:height", "630"],
    ["property", "og:url", meta.url],
    ["property", "og:type", meta.type],
    ["property", "og:locale", "ru_RU"],
    ["name", "twitter:card", "summary_large_image"],
    ["name", "twitter:title", meta.title],
    ["name", "twitter:description", meta.description],
    ["name", "twitter:image", meta.image],
    ["name", "description", meta.description],
  ];
  return tags
    .map(([attr, key, value]) => `<meta ${attr}="${key}" content="${escapeHtml(value)}" />`)
    .join("");
}

/** The parts of HTMLRewriter used here (the Workers global; a fake in the unit test) */
export interface RewriterElement {
  append(content: string, options?: { html?: boolean }): unknown;
  setInnerContent(content: string, options?: { html?: boolean }): unknown;
}
export interface Rewriter {
  on(selector: string, handlers: { element(el: RewriterElement): void }): Rewriter;
  transform(response: Response): Response;
}

export interface OgRequestDeps {
  request: Request;
  env: OgEnv;
  /** the app shell: env.ASSETS.fetch of "/" (the SPA index.html) */
  fetchIndex: (url: URL) => Promise<Response>;
  /** the request without changes (context.next) */
  next: () => Promise<Response>;
  fetch: FetchFn;
  createRewriter: () => Rewriter;
  /** the edge cache (caches.default); absent → no caching */
  cache?: Pick<Cache, "match" | "put"> | undefined;
  waitUntil?: ((p: Promise<unknown>) => void) | undefined;
}

export const OG_CACHE_SECONDS = 600;

/** The middleware body: only GET of the three routes is touched; everything else goes to next() unchanged */
export async function handleOgRequest(deps: OgRequestDeps): Promise<Response> {
  const { request } = deps;
  const url = new URL(request.url);
  const route = request.method === "GET" ? matchOgRoute(url.pathname) : null;
  if (!route) return deps.next();

  const cacheKey = new Request(`${url.origin}${url.pathname}`, { method: "GET" });
  if (deps.cache) {
    const hit = await deps.cache.match(cacheKey);
    if (hit) return hit;
  }

  const [index, data] = await Promise.all([
    deps.fetchIndex(new URL("/", url)),
    fetchOgData(route, deps.env, deps.fetch),
  ]);
  if (!index.ok || !(index.headers.get("content-type") ?? "").includes("text/html")) {
    return deps.next();
  }
  const meta = buildOgMeta(route, data, `${url.origin}${url.pathname}`, deps.env);
  const head = ogHeadHtml(meta);
  const rewritten = deps
    .createRewriter()
    .on("title", { element: (el) => void el.setInnerContent(meta.title) })
    .on("head", { element: (el) => void el.append(head, { html: true }) })
    .transform(index);

  const response = new Response(rewritten.body, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": `public, max-age=${OG_CACHE_SECONDS}`,
    },
  });
  if (deps.cache) {
    const put = deps.cache.put(cacheKey, response.clone());
    if (deps.waitUntil) deps.waitUntil(put);
    else await put;
  }
  return response;
}
