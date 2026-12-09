import { scryfallFetch } from "@/desktop/scryfall";
import { IS_DESKTOP } from "@/desktop/window";

/** How long to wait before the one retry of a call that got no answer. */
const RETRY_DELAY_MS = 1000;

/**
 * How long to stop calling Scryfall after a 429 that doesn't say. Scryfall's
 * own message asks for 60 seconds, and warns that a client that keeps going
 * gets its network blocked.
 */
const RATE_LIMIT_COOLDOWN_MS = 60_000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The cooldown a 429 asks for, from its Retry-After seconds if it has one. */
const getCooldownMs = (response: Response) => {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0
    ? seconds * 1000
    : RATE_LIMIT_COOLDOWN_MS;
};

/**
 * Scryfall answered 429, or did recently: no request was made, and none will
 * be until the cooldown ends. It's the user's request rate, not a bug.
 */
export class ScryfallRateLimitError extends Error {
  constructor() {
    super(
      "Scryfall is limiting how fast cards can be looked up. Wait a minute, then try again.",
    );
    this.name = "ScryfallRateLimitError";
  }
}

/**
 * Throttling utility for Scryfall API calls
 * Ensures a minimum delay between API requests to comply with rate limits
 */
export class ScryfallClient {
  private lastCallTime = 0;
  private readonly throttleDelay = 500; // 500ms delay between calls
  /** When Scryfall may be called again after a 429. */
  private rateLimitedUntil = 0;

  private async throttle() {
    const now = Date.now();
    const timeSinceLastCall = now - this.lastCallTime;

    if (timeSinceLastCall < this.throttleDelay) {
      await wait(this.throttleDelay - timeSinceLastCall);
    }

    this.lastCallTime = Date.now();
  }

  /**
   * Performs a throttled fetch request to Scryfall API. A network failure is
   * retried once. A 429 isn't: it rejects with a `ScryfallRateLimitError`,
   * and so does every call until the cooldown it asks for has passed.
   * (Scryfall's rate-limit responses can lack CORS headers, which the browser
   * reports as a network failure; that one retry covers those.)
   * @param url - The URL to fetch from
   * @param options - Fetch options (method, body, headers, etc.)
   * @returns Promise<Response> - The fetch response
   */
  async throttledFetch(url: string, options?: RequestInit): Promise<Response> {
    // The desktop app reaches Scryfall through Rust, not the webview.
    const send = IS_DESKTOP ? scryfallFetch : fetch;
    const request = async () => {
      await this.throttle();
      if (Date.now() < this.rateLimitedUntil) {
        throw new ScryfallRateLimitError();
      }
      const response = await send(url, {
        ...options,
        headers: {
          Accept: "application/json",
          ...options?.headers,
        },
      });
      if (response.status === 429) {
        this.rateLimitedUntil = Date.now() + getCooldownMs(response);
        throw new ScryfallRateLimitError();
      }
      return response;
    };

    try {
      return await request();
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }

    await wait(RETRY_DELAY_MS);
    return request();
  }

  /**
   * Performs a throttled GET request to Scryfall API
   * @param url - The URL to fetch from
   * @param options - Additional fetch options
   * @returns Promise<Response> - The fetch response
   */
  async get(
    url: string,
    options?: Omit<RequestInit, "method">,
  ): Promise<Response> {
    return this.throttledFetch(url, { ...options, method: "GET" });
  }

  /**
   * Performs a throttled POST request to Scryfall API
   * @param url - The URL to fetch from
   * @param body - The request body
   * @param options - Additional fetch options
   * @returns Promise<Response> - The fetch response
   */
  async post(
    url: string,
    body: unknown,
    options?: Omit<RequestInit, "method" | "body">,
  ): Promise<Response> {
    return this.throttledFetch(url, {
      ...options,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...options?.headers,
      },
      body: JSON.stringify(body),
    });
  }
}

// Global instance to ensure consistent throttling across all Scryfall API calls
export const scryfallClient = new ScryfallClient();
