import { scryfallFetch } from "@/desktop/scryfall";
import { IS_DESKTOP } from "@/desktop/window";

/** How long to wait before the one retry of a failed or rate-limited call. */
const RETRY_DELAY_MS = 1000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Throttling utility for Scryfall API calls
 * Ensures a minimum delay between API requests to comply with rate limits
 */
export class ScryfallClient {
  private lastCallTime = 0;
  private readonly throttleDelay = 500; // 500ms delay between calls

  private async throttle() {
    const now = Date.now();
    const timeSinceLastCall = now - this.lastCallTime;

    if (timeSinceLastCall < this.throttleDelay) {
      await wait(this.throttleDelay - timeSinceLastCall);
    }

    this.lastCallTime = Date.now();
  }

  /**
   * Performs a throttled fetch request to Scryfall API. A network failure or
   * a 429 is retried once: Scryfall's rate-limit responses can lack CORS
   * headers, which the browser reports as a network failure.
   * @param url - The URL to fetch from
   * @param options - Fetch options (method, body, headers, etc.)
   * @returns Promise<Response> - The fetch response
   */
  async throttledFetch(url: string, options?: RequestInit): Promise<Response> {
    // The desktop app reaches Scryfall through Rust, not the webview.
    const send = IS_DESKTOP ? scryfallFetch : fetch;
    const request = async () => {
      await this.throttle();
      return send(url, {
        ...options,
        headers: {
          Accept: "application/json",
          ...options?.headers,
        },
      });
    };

    try {
      const response = await request();
      if (response.status !== 429) return response;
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
