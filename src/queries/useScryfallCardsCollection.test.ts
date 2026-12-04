import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchScryfallCardsCollection } from "./useScryfallCardsCollection";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("fetchScryfallCardsCollection", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("maps found cards to their identifiers, skipping the misses", async () => {
    const bolt = { name: "Lightning Bolt" };
    const missing = { name: "Not A Card" };
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(json({ not_found: [missing], data: [bolt] })),
      ),
    );

    const found = { name: "Lightning Bolt" };
    const result = await fetchScryfallCardsCollection([missing, found]);

    expect(result.get(found)).toEqual(bolt);
    expect(result.has(missing)).toBe(false);
  });

  it("treats a response without not_found as all found", async () => {
    const bolt = { name: "Lightning Bolt" };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(json({ data: [bolt] }))),
    );

    const found = { name: "Lightning Bolt" };
    const result = await fetchScryfallCardsCollection([found]);

    expect(result.get(found)).toEqual(bolt);
  });

  it("throws Scryfall's error details instead of reading a missing list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          json({ object: "error", details: "Too many identifiers" }, 400),
        ),
      ),
    );

    await expect(
      fetchScryfallCardsCollection([{ name: "Lightning Bolt" }]),
    ).rejects.toThrow("Too many identifiers");
  });

  it("retries once when the request fails at the network level", async () => {
    const bolt = { name: "Lightning Bolt" };
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(json({ data: [bolt] }));
    vi.stubGlobal("fetch", fetchMock);

    const found = { name: "Lightning Bolt" };
    const result = await fetchScryfallCardsCollection([found]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.get(found)).toEqual(bolt);
  });
});
