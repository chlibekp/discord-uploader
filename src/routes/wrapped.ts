import { Hono } from "hono";
import type { AppDeps } from "../app.js";
import { renderCard } from "../wrapped/art/cards.js";
import { isSlide, slidesFor } from "../wrapped/slides.js";
import { loadSnapshot } from "../wrapped/snapshot.js";

/** Around 150 KB each. Discord keeps its own copy, so this only covers bursts. */
const CACHED_CARDS = 60;

/**
 * The card images Discord fetches for the /wrapped embeds. The id is an
 * unguessable hash naming one frozen set of numbers, so a URL never changes
 * what it shows and can be cached for good.
 */
export function wrappedRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  // Promises, so simultaneous requests for one card share a single render.
  const cache = new Map<string, Promise<Buffer>>();

  app.get("/wrapped/:id/:file{[a-z]+\\.gif}", async (c) => {
    const id = c.req.param("id");
    const slide = c.req.param("file").slice(0, -".gif".length);
    const snapshot = isSlide(slide) ? await loadSnapshot(deps.redis, id) : null;
    if (
      !snapshot ||
      !isSlide(slide) ||
      !slidesFor(snapshot.stats).includes(slide)
    )
      return c.text("Not found", 404);

    const key = `${id}/${slide}`;
    let card = cache.get(key);
    if (!card) {
      card = renderCard(slide, snapshot.stats);
      cache.set(key, card);
      card.catch(() => cache.delete(key));
      if (cache.size > CACHED_CARDS)
        cache.delete(cache.keys().next().value as string);
    }
    return c.body(new Uint8Array(await card), 200, {
      "Content-Type": "image/gif",
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    });
  });

  return app;
}
