import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { needsBleedFromFile } from "@/utils/add-bleed";
import { renderCardImage } from "@/utils/card-image";

import { isEditableImage, rerenderImage, setImageMargin } from "./image-margin";
import {
  getLocalImageQueryKey,
  getScryfallImageQueryKey,
  type LocalImageQueryData,
} from "./images";

const settings = vi.hoisted(() => ({ cardWidth: "63", cardHeight: "88" }));
vi.mock("@/store/settingsStore", () => ({
  useSettingsStore: { getState: () => ({ settings: { ...settings } }) },
}));
vi.mock("@/utils/add-bleed");
vi.mock("@/utils/card-image");

const local = getLocalImageQueryKey("hash");
const original = new File(["original"], "card.png", { type: "image/png" });
const rendered = new Blob(["rendered"]);
const image: LocalImageQueryData = {
  original,
  data: original,
  mimeType: "image/png",
  isUpscaled: false,
  hasBleed: false,
};

const looksBare = (bare: boolean) =>
  vi.mocked(needsBleedFromFile).mockResolvedValue(bare);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(renderCardImage).mockResolvedValue(rendered);
});

describe("rerenderImage", () => {
  it("goes by the image's shape on auto", async () => {
    looksBare(true);
    expect(await rerenderImage(local, image, 63, 88)).toEqual({
      data: rendered,
      hasBleed: true,
      margin: "auto",
    });
    looksBare(false);
    expect((await rerenderImage(local, image, 63, 88)).hasBleed).toBe(false);
  });

  it("takes the user's word over the shape", async () => {
    looksBare(true);
    const yes = await rerenderImage(local, image, 63, 88, "yes");
    expect(yes).toMatchObject({ hasBleed: false, margin: "yes" });
    looksBare(false);
    const no = await rerenderImage(local, image, 63, 88, "no");
    expect(no).toMatchObject({ hasBleed: true, margin: "no" });
    expect(needsBleedFromFile).not.toHaveBeenCalled();
  });

  it("keeps the choice when the card size changes", async () => {
    looksBare(true);
    const chosen = { ...image, margin: "yes" as const };
    const next = await rerenderImage(local, chosen, 70, 120);
    expect(next).toMatchObject({ hasBleed: false, margin: "yes" });
  });

  it("always adds a margin to Scryfall images on auto", async () => {
    looksBare(false);
    const key = getScryfallImageQueryKey("https://cards.scryfall.io/a.png");
    expect((await rerenderImage(key, image, 63, 88)).hasBleed).toBe(true);
    const next = await rerenderImage(key, image, 63, 88, "yes");
    expect(next.hasBleed).toBe(false);
  });

  it("keeps the upscaled image and darkened edges", async () => {
    looksBare(true);
    const upscaledOriginal = new Blob(["upscaled"]);
    await rerenderImage(
      local,
      { ...image, upscaledOriginal, isUpscaled: true, hasDarkenedEdges: true },
      63,
      88,
    );
    expect(renderCardImage).toHaveBeenCalledWith(
      upscaledOriginal,
      "image/png",
      63,
      88,
      { hasBleed: true, hasDarkenedEdges: true },
    );
  });
});

it("can't redraw an image without its original", () => {
  expect(isEditableImage(undefined)).toBe(false);
  expect(isEditableImage({ data: rendered, mimeType: "image/png" })).toBe(
    false,
  );
  expect(isEditableImage(image)).toBe(true);
});

describe("setImageMargin", () => {
  const start = (state: Partial<LocalImageQueryData> = {}) => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(local, { ...image, ...state });
    settings.cardWidth = "63";
    return {
      queryClient,
      read: () => queryClient.getQueryData<LocalImageQueryData>(local),
    };
  };
  /** Holds a drawing until it is let go. */
  const holdNextDrawing = (result: Blob) => {
    let finish = () => {};
    vi.mocked(renderCardImage).mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve(result))),
    );
    return () => finish();
  };

  it("stores the choice and draws the image", async () => {
    const { queryClient, read } = start();
    const done = setImageMargin(queryClient, local, "no");
    expect(read()).toMatchObject({ margin: "no", isProcessing: true });
    await done;
    expect(read()).toMatchObject({
      data: rendered,
      hasBleed: true,
      margin: "no",
      isProcessing: false,
    });
  });

  it("ends on the last choice, whichever is drawn first", async () => {
    const { queryClient, read } = start();
    const letGo = holdNextDrawing(new Blob(["slow"]));
    const first = setImageMargin(queryClient, local, "no");
    await setImageMargin(queryClient, local, "yes");
    letGo();
    await first;
    expect(read()).toMatchObject({
      data: rendered,
      hasBleed: false,
      margin: "yes",
      isProcessing: false,
    });
  });

  it("draws again when the card size changes meanwhile", async () => {
    const { queryClient, read } = start();
    const letGo = holdNextDrawing(new Blob(["old size"]));
    const done = setImageMargin(queryClient, local, "no");
    await vi.waitFor(() => expect(renderCardImage).toHaveBeenCalled());
    settings.cardWidth = "70";
    letGo();
    await done;
    expect(vi.mocked(renderCardImage).mock.lastCall?.[2]).toBe(70);
    expect(read()?.data).toBe(rendered);
  });

  it("goes back to the choice it had when it can't be drawn", async () => {
    const { queryClient, read } = start({ margin: "yes" });
    vi.mocked(renderCardImage).mockRejectedValueOnce(new Error("no"));
    await expect(setImageMargin(queryClient, local, "no")).rejects.toThrow();
    expect(read()).toMatchObject({
      data: original,
      margin: "yes",
      isProcessing: false,
    });
  });
});
