import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getRateLimitBucket,
  ScryfallClient,
  ScryfallRateLimitError,
} from "./scryfallClient";

const CARD_URL = "https://api.scryfall.com/cards/named?exact=Lightning+Bolt";

const json = (body: unknown, status = 200, headers?: HeadersInit) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const rateLimited = (headers?: HeadersInit) =>
  json(
    { object: "error", status: 429, details: "You are being rate-limited" },
    429,
    headers,
  );

/** Settle `promise` while letting the client's throttle timers run. */
const settle = async <T>(
  promise: Promise<T>,
): Promise<{ value?: T; error?: unknown }> => {
  const settled = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.runAllTimersAsync();
  return settled;
};

describe("ScryfallClient", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("stops at a 429 instead of retrying it", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(rateLimited()));
    vi.stubGlobal("fetch", fetchMock);

    const result = await settle(new ScryfallClient().get(CARD_URL));

    expect(result.error).toBeInstanceOf(ScryfallRateLimitError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends nothing until a minute after a 429", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(rateLimited())
      .mockResolvedValue(json({ name: "Lightning Bolt" }));
    vi.stubGlobal("fetch", fetchMock);
    const client = new ScryfallClient();

    await settle(client.get(CARD_URL));
    vi.advanceTimersByTime(30_000);
    const during = await settle(client.get(CARD_URL));

    expect(during.error).toBeInstanceOf(ScryfallRateLimitError);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(30_000);
    const after = await settle(client.get(CARD_URL));

    expect(after.value).toBeInstanceOf(Response);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("waits as long as Retry-After asks", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(rateLimited({ "retry-after": "5" }))
      .mockResolvedValue(json({ name: "Lightning Bolt" }));
    vi.stubGlobal("fetch", fetchMock);
    const client = new ScryfallClient();

    await settle(client.get(CARD_URL));
    vi.advanceTimersByTime(5_000);
    const after = await settle(client.get(CARD_URL));

    expect(after.value).toBeInstanceOf(Response);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries once when the request gets no answer", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue(json({ name: "Lightning Bolt" }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await settle(new ScryfallClient().get(CARD_URL));

    expect(result.value).toBeInstanceOf(Response);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("getRateLimitBucket", () => {
  it.each([
    ["/cards/search?q=bolt", "/cards/search", 500],
    ["/cards/named?exact=Bolt", "/cards/named", 500],
    ["/cards/random", "/cards/random", 500],
    ["/cards/collection", "/cards/collection", 500],
    ["/cards/manifest/abc", "/cards/manifest", 6000],
    ["/cards/lea/161/ja", "default", 100],
    ["/cards/searchable", "default", 100],
  ])("puts %s in %s, %d ms apart", (path, bucket, intervalMs) => {
    expect(getRateLimitBucket(`https://api.scryfall.com${path}`)).toEqual({
      bucket,
      intervalMs,
    });
  });
});

describe("ScryfallClient throttling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Sends `urls` all at once; returns when each went out, from the first. */
  const sendTimes = async (urls: string[]) => {
    const sent = new Map<string, number[]>();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        sent.set(url, [...(sent.get(url) ?? []), Date.now()]);
        return Promise.resolve(json({}));
      }),
    );
    const client = new ScryfallClient();
    const start = Date.now();
    await settle(Promise.all(urls.map((url) => client.get(url))));
    return urls.map((url) => sent.get(url)!.shift()! - start);
  };

  const SCRYFALL = "https://api.scryfall.com";

  it("spaces out requests that arrive together, not just the first two", async () => {
    const search = `${SCRYFALL}/cards/search?q=bolt`;
    expect(await sendTimes([search, search, search])).toEqual([0, 500, 1000]);
  });

  it("keeps each route's limit to itself", async () => {
    expect(
      await sendTimes([
        `${SCRYFALL}/cards/search?q=bolt`,
        `${SCRYFALL}/cards/collection`,
        `${SCRYFALL}/cards/lea/161/ja`,
        `${SCRYFALL}/cards/lea/162/ja`,
      ]),
    ).toEqual([0, 0, 0, 100]);
  });

  it("waits six seconds between manifest requests", async () => {
    const manifest = `${SCRYFALL}/cards/manifest/abc`;
    expect(await sendTimes([manifest, manifest])).toEqual([0, 6000]);
  });
});
