import { beforeEach, describe, expect, it, vi } from "vitest";

import { scryfallFetch, scryfallImageSrc } from "./scryfall";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  convertFileSrc: (path: string, protocol: string) =>
    `http://${protocol}.localhost/${encodeURIComponent(path)}`,
}));

describe("scryfallFetch", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("sends the method, URL and parsed body to Rust", async () => {
    invoke.mockResolvedValue({ status: 200, body: { data: [] } });

    const response = await scryfallFetch(
      "https://api.scryfall.com/cards/collection",
      { method: "POST", body: JSON.stringify({ identifiers: [] }) },
    );

    expect(invoke).toHaveBeenCalledWith("scryfall_request", {
      url: "https://api.scryfall.com/cards/collection",
      method: "POST",
      body: { identifiers: [] },
    });
    expect(response.ok).toBe(true);
    expect(await response.json()).toEqual({ data: [] });
  });

  it("answers Scryfall's errors as responses", async () => {
    invoke.mockResolvedValue({
      status: 404,
      body: { object: "error", details: "No card found" },
    });

    const response = await scryfallFetch(
      "https://api.scryfall.com/cards/mh3/1/ja",
    );

    expect(invoke).toHaveBeenCalledWith(
      "scryfall_request",
      expect.objectContaining({ method: "GET", body: undefined }),
    );
    expect(response.ok).toBe(false);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      object: "error",
      details: "No card found",
    });
  });

  it("rejects with a TypeError when Scryfall can't be reached", async () => {
    invoke.mockRejectedValue({ message: "Couldn't reach the server." });

    await expect(
      scryfallFetch("https://api.scryfall.com/cards/search?q=x"),
    ).rejects.toEqual(new TypeError("Couldn't reach the server."));
  });
});

describe("scryfallImageSrc", () => {
  it("routes Scryfall's images through the scryfall-img scheme", () => {
    const uri = "https://cards.scryfall.io/png/front/6/d/6d.png?1562086395";
    expect(scryfallImageSrc(uri)).toBe(
      `http://scryfall-img.localhost/${encodeURIComponent(uri)}`,
    );
  });

  it("leaves other images alone", () => {
    expect(scryfallImageSrc("https://example.com/card.png")).toBeNull();
    expect(scryfallImageSrc("http://cards.scryfall.io/a.png")).toBeNull();
    expect(scryfallImageSrc("not a url")).toBeNull();
  });
});
