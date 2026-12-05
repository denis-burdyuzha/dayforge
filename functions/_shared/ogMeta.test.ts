import { describe, expect, it, vi } from "vitest";

import {
  buildOgMeta,
  handleOgRequest,
  matchOgRoute,
  type OgRequestDeps,
  type Rewriter,
  type RewriterElement,
} from "./ogMeta";

const ENV = { SUPABASE_URL: "https://proj.supabase.co", SUPABASE_ANON_KEY: "anon-key" };
const INDEX_HTML =
  '<!doctype html><html><head><meta charset="UTF-8" /><title>dayforge</title></head><body></body></html>';

/** Enough of HTMLRewriter for <title> and <head>: setInnerContent / append before </head> */
class FakeRewriter implements Rewriter {
  private handlers: { selector: string; element(el: RewriterElement): void }[] = [];
  on(selector: string, h: { element(el: RewriterElement): void }) {
    this.handlers.push({ selector, element: h.element });
    return this;
  }
  transform(response: Response): Response {
    const body = response.text().then((html) => {
      let out = html;
      for (const h of this.handlers) {
        const el: RewriterElement = {
          append: (content) => {
            out = out.replace(`</${h.selector}>`, `${content}</${h.selector}>`);
          },
          setInnerContent: (content) => {
            const esc = content.replace(/&/g, "&amp;").replace(/</g, "&lt;");
            out = out.replace(
              new RegExp(`<${h.selector}>[\\s\\S]*?</${h.selector}>`),
              `<${h.selector}>${esc}</${h.selector}>`,
            );
          },
        };
        h.element(el);
      }
      return out;
    });
    const stream = new ReadableStream({
      async start(c) {
        c.enqueue(new TextEncoder().encode(await body));
        c.close();
      },
    });
    return new Response(stream, { headers: response.headers });
  }
}

function rpcFetch(result: unknown, status = 200) {
  return vi.fn(
    async () =>
      new Response(JSON.stringify(result), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
}

function deps(path: string, fetchFn: OgRequestDeps["fetch"], extra: Partial<OgRequestDeps> = {}) {
  const next = vi.fn(async () => new Response("next", { status: 200 }));
  const fetchIndex = vi.fn(
    async () => new Response(INDEX_HTML, { headers: { "content-type": "text/html" } }),
  );
  const d: OgRequestDeps = {
    request: new Request(`https://dayforge.pages.dev${path}`),
    env: ENV,
    fetchIndex,
    next,
    fetch: fetchFn,
    createRewriter: () => new FakeRewriter(),
    ...extra,
  };
  return { d, next, fetchIndex };
}

const metaContent = (html: string, key: string) =>
  new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`).exec(html)?.[1];

describe("og middleware: routes", () => {
  it("matches only the three routes with valid keys", () => {
    expect(matchOgRoute("/c/test_chasov")).toEqual({ kind: "character", handle: "test_chasov" });
    expect(matchOgRoute("/c/Test_Chasov/")).toEqual({ kind: "character", handle: "test_chasov" });
    expect(matchOgRoute("/invite/ABCD2345")).toEqual({ kind: "invite", code: "ABCD2345" });
    expect(matchOgRoute("/challenge/QWERTY234567")).toEqual({
      kind: "challenge",
      token: "QWERTY234567",
    });
    for (const p of [
      "/",
      "/app",
      "/c/",
      "/c/a",
      "/c/x/y",
      "/invite/%E0",
      "/c/bad-handle!",
      "/login",
    ]) {
      expect(matchOgRoute(p)).toBeNull();
    }
  });
});

describe("og middleware: request", () => {
  it("character: RPC with apikey only, og/twitter tags, title, owner image, 10 min cache", async () => {
    const fetchFn = rpcFetch({
      name: "Тест <Часов>",
      class: "warrior",
      level: 12,
      days_in_path: 21,
      title: { rank: "Адепт", skill_name: "Бег", icon: "running" },
      og_image_owner: "user-1",
    });
    const { d, next } = deps("/c/test_chasov", fetchFn);
    const res = await handleOgRequest(d);
    const html = await res.text();

    expect(next).not.toHaveBeenCalled();
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://proj.supabase.co/rest/v1/rpc/get_public_character");
    expect(init.headers).toEqual({ apikey: "anon-key", "Content-Type": "application/json" });
    expect(JSON.parse(String(init.body))).toEqual({ p_handle: "test_chasov" });

    expect(metaContent(html, "og:title")).toBe("Тест &lt;Часов&gt; — Воин, 12 уровень");
    expect(metaContent(html, "og:description")).toBe("Адепт · Бег. 21 день в пути в Dayforge");
    expect(metaContent(html, "og:image")).toBe(
      "https://proj.supabase.co/storage/v1/object/public/og/user-1/character.png",
    );
    expect(metaContent(html, "og:url")).toBe("https://dayforge.pages.dev/c/test_chasov");
    expect(metaContent(html, "og:type")).toBe("profile");
    expect(metaContent(html, "twitter:card")).toBe("summary_large_image");
    expect(html).toContain("<title>Тест &lt;Часов> — Воин, 12 уровень</title>");
    expect(html.indexOf("og:title")).toBeLessThan(html.indexOf("</head>"));
    expect(res.headers.get("cache-control")).toBe("public, max-age=600");
  });

  it("hidden / unknown character (RPC null) → generic texts and /og-default.png", async () => {
    const { d } = deps("/c/nobody_here", rpcFetch(null));
    const html = await (await handleOgRequest(d)).text();
    expect(metaContent(html, "og:image")).toBe("https://dayforge.pages.dev/og-default.png");
    expect(metaContent(html, "og:title")).toContain("Dayforge");
  });

  it("no images uploaded yet (og_image_owner null) → /og-default.png", () => {
    const meta = buildOgMeta(
      { kind: "character", handle: "abc" },
      {
        name: "А",
        class: "explorer",
        level: 1,
        days_in_path: 1,
        title: null,
        og_image_owner: null,
      },
      "https://x.dev/c/abc",
      ENV,
    );
    expect(meta.image).toBe("https://x.dev/og-default.png");
    expect(meta.title).toBe("А — Исследователь, 1 уровень");
    expect(meta.description).toBe("1 день в пути в Dayforge");
  });

  it("invite → creator's invite.png and the invite texts", async () => {
    const fetchFn = rpcFetch({ name: "Альфа", class: "explorer", og_image_owner: "u2" });
    const { d } = deps("/invite/ABCD2345", fetchFn);
    const html = await (await handleOgRequest(d)).text();
    expect(
      JSON.parse(String((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body)),
    ).toEqual({
      p_code: "ABCD2345",
    });
    expect(metaContent(html, "og:title")).toBe("Альфа зовёт тебя в Dayforge");
    expect(metaContent(html, "og:description")).toBe(
      "Пиши план и итоги дня обычным текстом — персонаж растёт от реальных дел",
    );
    expect(metaContent(html, "og:image")).toBe(
      "https://proj.supabase.co/storage/v1/object/public/og/u2/invite.png",
    );
  });

  it("challenge → «бросает вызов» and the conditions", async () => {
    const fetchFn = rpcFetch({
      creator_name: "Бета",
      metric: "skill_hours",
      skill_name: "Английский",
      duration_days: 7,
      og_image_owner: "u3",
    });
    const { d } = deps("/challenge/QWERTY234567", fetchFn);
    const html = await (await handleOgRequest(d)).text();
    expect(metaContent(html, "og:title")).toBe("Бета бросает тебе вызов");
    expect(metaContent(html, "og:description")).toBe("Кто больше часов «Английского» за 7 дней");
    expect(metaContent(html, "og:image")).toContain("/og/u3/invite.png");

    const plan = buildOgMeta(
      { kind: "challenge", token: "x" },
      { creator_name: "Б", metric: "plan_days", duration_days: 3 },
      "https://x.dev/challenge/x",
      ENV,
    );
    expect(plan.description).toBe("Кто больше дней с выполненным планом за 3 дня");
  });

  it("RPC error, network error, or no env → still the app shell with generic meta", async () => {
    for (const fetchFn of [
      rpcFetch({ message: "boom" }, 500),
      vi.fn(async () => {
        throw new Error("offline");
      }),
    ]) {
      const { d } = deps("/invite/ABCD2345", fetchFn);
      const res = await handleOgRequest(d);
      expect(res.status).toBe(200);
      expect(metaContent(await res.text(), "og:image")).toBe(
        "https://dayforge.pages.dev/og-default.png",
      );
    }
    const noEnvFetch = rpcFetch({});
    const { d } = deps("/invite/ABCD2345", noEnvFetch, { env: {} });
    await handleOgRequest(d);
    expect(noEnvFetch).not.toHaveBeenCalled();
  });

  it("other paths and non-GET go to next() untouched, without RPC", async () => {
    for (const [path, method] of [
      ["/app", "GET"],
      ["/assets/index.js", "GET"],
      ["/c/test_chasov", "POST"],
    ] as const) {
      const fetchFn = rpcFetch({});
      const { d, next, fetchIndex } = deps(path, fetchFn, {
        request: new Request(`https://dayforge.pages.dev${path}`, { method }),
      });
      expect(await (await handleOgRequest(d)).text()).toBe("next");
      expect(next).toHaveBeenCalledOnce();
      expect(fetchFn).not.toHaveBeenCalled();
      expect(fetchIndex).not.toHaveBeenCalled();
    }
  });

  it("cache: a hit is returned as is; a miss is stored", async () => {
    const store = new Map<string, Response>();
    const cache = {
      match: vi.fn(async (req: RequestInfo | URL) =>
        store.get(String((req as Request).url))?.clone(),
      ),
      put: vi.fn(async (req: RequestInfo | URL, res: Response) => {
        store.set(String((req as Request).url), res);
      }),
    };
    const fetchFn = rpcFetch({ name: "Альфа", og_image_owner: null });
    const first = deps("/invite/ABCD2345", fetchFn, { cache });
    await handleOgRequest(first.d);
    expect(cache.put).toHaveBeenCalledOnce();
    const second = deps("/invite/ABCD2345", fetchFn, { cache });
    const html = await (await handleOgRequest(second.d)).text();
    expect(fetchFn).toHaveBeenCalledOnce();
    expect(second.fetchIndex).not.toHaveBeenCalled();
    expect(metaContent(html, "og:title")).toBe("Альфа зовёт тебя в Dayforge");
  });
});
