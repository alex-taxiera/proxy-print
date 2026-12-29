import { afterEach, describe, expect, it, vi } from "vitest";

import type { Image } from "@/context/ImagesContext";
import type { Settings } from "@/context/SettingsContext";

import {
  getImageSignature,
  getQueryDataForImage,
  type LocalImageQueryData,
  type MarginChoice,
} from "./images";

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

describe("a margin chosen for the default card back", () => {
  const file = new File(["back"], "back.png", { type: "image/png" });
  const load = (margin: MarginChoice) => {
    const back = { uuid: "u2", file, hash: "h", margin } as Image;
    // No card size, so that added bleed leaves the image as it is.
    const settings = { cardWidth: "0", cardHeight: "0" } as Settings;
    const { queryFn } = getQueryDataForImage(back, settings);
    if (typeof queryFn !== "function") throw new Error("no queryFn");
    return queryFn({ signal: new AbortController().signal } as never);
  };

  it("is used when its image is loaded again", async () => {
    await expect(load("yes")).resolves.toMatchObject({
      hasBleed: false,
      margin: "yes",
    });
    await expect(load("no")).resolves.toMatchObject({
      hasBleed: true,
      margin: "no",
    });
  });
});

describe("getImageSignature", () => {
  const file = new File(["card"], "card.png", { type: "image/png" });
  const image: LocalImageQueryData = {
    original: file,
    data: file,
    mimeType: "image/png",
    isUpscaled: false,
    hasBleed: false,
  };

  it("changes with the margin chosen, even when the image doesn't", () => {
    const saved = getImageSignature(image);
    expect(getImageSignature({ ...image, margin: "auto" })).toBe(saved);
    expect(getImageSignature({ ...image, margin: "yes" })).not.toBe(saved);
  });

  it("changes when the image is drawn again", () => {
    const next = { ...image, data: new Blob(["a longer image"]) };
    expect(getImageSignature(next)).not.toBe(getImageSignature(image));
  });
});
