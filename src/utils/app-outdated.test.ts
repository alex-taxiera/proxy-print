import { describe, expect, it, vi } from "vitest";

import { checkAppVersion } from "./app-outdated";

const page = (entry: string) =>
  `<!doctype html><html><head><script type="module" crossorigin src="${entry}"></script></head></html>`;

const serve = (body: string, status = 200) =>
  vi.fn(() => Promise.resolve(new Response(body, { status })));

describe("checkAppVersion", () => {
  it("is current while the site still serves this page's entry script", async () => {
    const fetchPage = serve(page("/assets/index-old.js"));
    await expect(
      checkAppVersion("/assets/index-old.js", fetchPage),
    ).resolves.toBe("current");
    expect(fetchPage).toHaveBeenCalledWith("/", { cache: "no-store" });
  });

  it("is outdated once the site serves a different entry script", async () => {
    await expect(
      checkAppVersion(
        "/assets/index-old.js",
        serve(page("/assets/index-new.js")),
      ),
    ).resolves.toBe("outdated");
  });

  it("is unknown without a known entry script", async () => {
    const fetchPage = serve(page("/assets/index-new.js"));
    await expect(checkAppVersion(undefined, fetchPage)).resolves.toBe(
      "unknown",
    );
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it("is unknown when the site answers with an error", async () => {
    await expect(
      checkAppVersion("/assets/index-old.js", serve("", 503)),
    ).resolves.toBe("unknown");
  });

  it("is unreachable when no answer comes back", async () => {
    await expect(
      checkAppVersion("/assets/index-old.js", () =>
        Promise.reject(new TypeError("Failed to fetch")),
      ),
    ).resolves.toBe("unreachable");
  });

  it("is unreachable when the connection drops mid-page", async () => {
    const response = new Response("");
    vi.spyOn(response, "text").mockRejectedValue(
      new TypeError("network error"),
    );
    await expect(
      checkAppVersion("/assets/index-old.js", () => Promise.resolve(response)),
    ).resolves.toBe("unreachable");
  });
});
