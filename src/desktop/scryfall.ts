import * as Sentry from "@sentry/react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { z } from "zod";

/**
 * Scryfall through the Rust side (src-tauri/src/scryfall.rs), so the desktop
 * webview never calls Scryfall itself: the API through the
 * `scryfall_request` command, card images through the `scryfall-img` scheme.
 */

const ReplySchema = z.object({
  status: z.number(),
  body: z.unknown(),
});

const CommandErrorSchema = z.object({ message: z.string() });

/** Statuses a `Response` can't be built with a body for. */
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

const parseBody = (body: RequestInit["body"]): unknown => {
  if (body == null) return undefined;
  if (typeof body !== "string") {
    throw new Error("Scryfall requests can only send a JSON string body.");
  }
  return JSON.parse(body) as unknown;
};

/**
 * A `fetch` for `api.scryfall.com` that goes through Rust. Every answer
 * Scryfall gives, errors included, comes back as a `Response`. A request that
 * got no answer rejects with a `TypeError`, as `fetch` does.
 */
export const scryfallFetch = async (
  url: string,
  init?: RequestInit,
): Promise<Response> => {
  const method = (init?.method ?? "GET").toUpperCase();

  return Sentry.startSpan(
    {
      name: `scryfall ${method} ${new URL(url).pathname}`,
      op: "http.client",
      attributes: { "http.request.method": method },
    },
    async () => {
      let reply: unknown;
      try {
        reply = await invoke<unknown>("scryfall_request", {
          url,
          method,
          body: parseBody(init?.body),
        });
      } catch (error) {
        const parsed = CommandErrorSchema.safeParse(error);
        throw new TypeError(
          parsed.success
            ? parsed.data.message
            : typeof error === "string"
              ? error
              : "The Scryfall request failed.",
        );
      }

      const { status, body } = ReplySchema.parse(reply);
      return new Response(
        NULL_BODY_STATUSES.has(status) ? null : JSON.stringify(body ?? null),
        { status, headers: { "content-type": "application/json" } },
      );
    },
  );
};

const IMAGE_HOST = "cards.scryfall.io";

/**
 * The URL that loads a Scryfall card image through Rust, or null for an
 * image Rust won't fetch (one not on Scryfall's image host).
 */
export const scryfallImageSrc = (uri: string): string | null => {
  try {
    const url = new URL(uri);
    if (url.protocol !== "https:" || url.host !== IMAGE_HOST) return null;
  } catch {
    return null;
  }
  return convertFileSrc(uri, "scryfall-img");
};
