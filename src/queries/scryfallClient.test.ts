import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ScryfallClient, ScryfallRateLimitError } from "./scryfallClient";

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
