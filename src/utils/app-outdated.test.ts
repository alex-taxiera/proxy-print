import { describe, expect, it, vi } from "vitest";

import { isAppOutdated } from "./app-outdated";

const page = (entry: string) =>
  `<!doctype html><html><head><script type="module" crossorigin src="${entry}"></script></head></html>`;

const serve = (body: string, status = 200) =>
  vi.fn(() => Promise.resolve(new Response(body, { status })));

describe("isAppOutdated", () => {
  it("is false while the site still serves this page's entry script", async () => {
    const fetchPage = serve(page("/assets/index-old.js"));
    await expect(
      isAppOutdated("/assets/index-old.js", fetchPage),
    ).resolves.toBe(false);
    expect(fetchPage).toHaveBeenCalledWith("/", { cache: "no-store" });
  });

  it("is true once the site serves a different entry script", async () => {
    await expect(
      isAppOutdated(
        "/assets/index-old.js",
        serve(page("/assets/index-new.js")),
      ),
    ).resolves.toBe(true);
  });

  it("is false without a known entry script", async () => {
    const fetchPage = serve(page("/assets/index-new.js"));
    await expect(isAppOutdated(undefined, fetchPage)).resolves.toBe(false);
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it("is false when the page can't be fetched", async () => {
    await expect(
      isAppOutdated("/assets/index-old.js", serve("", 503)),
    ).resolves.toBe(false);
    await expect(
      isAppOutdated("/assets/index-old.js", () =>
        Promise.reject(new TypeError("Failed to fetch")),
      ),
    ).resolves.toBe(false);
  });
});
