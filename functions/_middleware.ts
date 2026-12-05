/**
 * Cloudflare Pages middleware: link previews (og:*, twitter:*) for /c/:handle, /invite/:code, /challenge/:token.
 * Other paths pass through unchanged. Logic and tests — functions/_shared/ogMeta.ts. Setup — docs/ai-context/deploy.md.
 */
import { handleOgRequest, type OgEnv, type Rewriter } from "./_shared/ogMeta";

interface PagesContext {
  request: Request;
  env: OgEnv & { ASSETS: { fetch: (input: URL | string) => Promise<Response> } };
  next: () => Promise<Response>;
  waitUntil: (p: Promise<unknown>) => void;
}

declare const HTMLRewriter: { new (): Rewriter };

export const onRequest = (context: PagesContext): Promise<Response> =>
  handleOgRequest({
    request: context.request,
    env: context.env,
    fetchIndex: (url) => context.env.ASSETS.fetch(url),
    next: () => context.next(),
    fetch: (input, init) => fetch(input, init),
    createRewriter: () => new HTMLRewriter(),
    cache: (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default,
    waitUntil: (p) => context.waitUntil(p),
  });
