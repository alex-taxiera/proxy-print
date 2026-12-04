import { afterEach, describe, expect, it, vi } from "vitest";

import type { Image } from "@/context/ImagesContext";
import type { Settings } from "@/context/SettingsContext";

import { getQueryDataForImage } from "./images";

const googleImage = { uuid: "u1", id: "abc", name: "Card" } as Image;

const runQuery = () => {
  const { queryFn } = getQueryDataForImage(googleImage, {} as Settings);
  if (typeof queryFn !== "function") throw new Error("no queryFn");
  return queryFn({ signal: new AbortController().signal } as never);
};

const stubFetch = (response: Response) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(response)),
  );

describe("MPC image query", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the image and its type", async () => {
    stubFetch(
      new Response(new Blob(["jpg"]), {
        headers: { "content-type": "image/jpeg" },
      }),
    );
    await expect(runQuery()).resolves.toMatchObject({ mimeType: "image/jpeg" });
  });

  it("rejects an error status rather than caching the error body", async () => {
    stubFetch(new Response("Not found", { status: 404 }));
    await expect(runQuery()).rejects.toThrow("404");
  });

  it("rejects a non-image response such as an HTML error page", async () => {
    stubFetch(
      new Response("<html></html>", {
        headers: { "content-type": "text/html" },
      }),
    );
    await expect(runQuery()).rejects.toThrow("text/html");
  });
});
