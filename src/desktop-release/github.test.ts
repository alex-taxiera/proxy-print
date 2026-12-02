import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchDesktopRelease, type Release } from "./github";

const release = (tag_name: string, prerelease = false): Release => ({
  tag_name,
  name: tag_name,
  prerelease,
  html_url: `https://github.com/alex-taxiera/proxy-print/releases/tag/${tag_name}`,
  assets: [],
});

/** Answers each releases API path with a release, or 404 when it has none. */
function stubGitHub(releases: Record<string, Release>) {
  const fetch = vi.fn((url: string) => {
    const path = url.replace(/^.*\/releases\//, "");
    const found = releases[path];
    return Promise.resolve(
      found
        ? new Response(JSON.stringify(found), { status: 200 })
        : new Response("Not Found", { status: 404 }),
    );
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchDesktopRelease", () => {
  const stable = release("v2.2.0");
  const beta = release("desktop-beta", true);

  it("offers the trunk beta where betas are offered", async () => {
    stubGitHub({ latest: stable, "tags/desktop-beta": beta });
    await expect(fetchDesktopRelease({ beta: true })).resolves.toEqual(beta);
  });

  it("falls back to the latest release when there is no beta", async () => {
    stubGitHub({ latest: stable });
    await expect(fetchDesktopRelease({ beta: true })).resolves.toEqual(stable);
  });

  it("never asks for the beta where betas aren't offered", async () => {
    const fetch = stubGitHub({ latest: stable, "tags/desktop-beta": beta });
    await expect(fetchDesktopRelease({ beta: false })).resolves.toEqual(stable);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("resolves to null when nothing is published", async () => {
    stubGitHub({});
    await expect(fetchDesktopRelease({ beta: true })).resolves.toBeNull();
  });

  it("rejects when GitHub fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("", { status: 403 }))),
    );
    await expect(fetchDesktopRelease({ beta: false })).rejects.toThrow(
      "GitHub answered 403.",
    );
  });
});
