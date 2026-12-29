import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useCardSizeRedrawStore } from "@/store/cardSizeRedrawStore";

import { REDRAW_DELAY_MS, scheduleCardSizeRedraw } from "./card-size-redraw";
import { MAX_CONCURRENT_RENDERS, rerenderImage } from "./image-margin";
import {
  getGoogleImageQueryKey,
  getLocalImageQueryKey,
  type LocalImageQueryData,
} from "./images";

const settings = vi.hoisted(() => ({ cardWidth: "63", cardHeight: "88" }));
vi.mock("@/store/settingsStore", () => ({
  useSettingsStore: { getState: () => ({ settings }) },
}));
vi.mock("./image-margin", async (original) => ({
  ...(await original<typeof import("./image-margin")>()),
  rerenderImage: vi.fn(),
}));

const file = new File(["card"], "card.png", { type: "image/png" });
const drawn = new Blob(["drawn again"]);
const image: LocalImageQueryData = {
  original: file,
  data: file,
  mimeType: "image/png",
  isUpscaled: false,
  hasBleed: false,
};

let queryClient: QueryClient;
const add = (count: number) => {
  for (let i = 0; i < count; i++) {
    queryClient.setQueryData(getLocalImageQueryKey(String(i)), image);
  }
};
const read = (hash: string) =>
  queryClient.getQueryData<LocalImageQueryData>(getLocalImageQueryKey(hash));
const isRedrawing = () => useCardSizeRedrawStore.getState().isRedrawing;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  queryClient = new QueryClient();
  settings.cardWidth = "63";
  vi.mocked(rerenderImage)
    .mockReset()
    .mockImplementation((_, { margin = "auto" }) =>
      Promise.resolve({ data: drawn, hasBleed: true, margin }),
    );
});
afterEach(() => vi.useRealTimers());

describe("scheduleCardSizeRedraw", () => {
  it("draws once, at the size typing ends on", async () => {
    add(1);
    for (const width of ["2", "24", "248"]) {
      settings.cardWidth = width;
      scheduleCardSizeRedraw(queryClient);
      await vi.advanceTimersByTimeAsync(REDRAW_DELAY_MS / 2);
    }
    expect(rerenderImage).not.toHaveBeenCalled();
    expect(isRedrawing()).toBe(true);

    await vi.runAllTimersAsync();
    expect(rerenderImage).toHaveBeenCalledTimes(1);
    expect(vi.mocked(rerenderImage).mock.calls[0][2]).toBe(248);
    expect(read("0")).toMatchObject({ data: drawn, hasBleed: true });
    expect(isRedrawing()).toBe(false);
  });

  it("draws only a few cards at a time", async () => {
    let active = 0;
    let most = 0;
    vi.mocked(rerenderImage).mockImplementation(async () => {
      most = Math.max(most, ++active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active--;
      return { data: drawn, hasBleed: true, margin: "auto" };
    });
    add(20);
    scheduleCardSizeRedraw(queryClient);
    await vi.runAllTimersAsync();
    expect(rerenderImage).toHaveBeenCalledTimes(20);
    expect(most).toBe(MAX_CONCURRENT_RENDERS);
  });

  it("keeps a margin chosen while the card was being drawn", async () => {
    add(1);
    vi.mocked(rerenderImage).mockImplementationOnce(async () => {
      queryClient.setQueryData(getLocalImageQueryKey("0"), {
        ...image,
        margin: "yes",
      });
      return Promise.resolve({ data: file, hasBleed: true, margin: "auto" });
    });
    scheduleCardSizeRedraw(queryClient);
    await vi.runAllTimersAsync();
    expect(read("0")).toMatchObject({ data: drawn, margin: "yes" });
  });

  it("carries on past a card that can't be drawn or changed", async () => {
    add(2);
    const mpcFill = { data: file, mimeType: "image/png" };
    queryClient.setQueryData(getGoogleImageQueryKey("id"), mpcFill);
    vi.mocked(rerenderImage).mockRejectedValueOnce(new Error("no"));
    scheduleCardSizeRedraw(queryClient);
    await vi.runAllTimersAsync();
    expect(read("0")).toEqual(image);
    expect(read("1")?.data).toBe(drawn);
    expect(queryClient.getQueryData(getGoogleImageQueryKey("id"))).toBe(
      mpcFill,
    );
    expect(isRedrawing()).toBe(false);
  });
});
