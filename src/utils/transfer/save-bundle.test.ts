import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ByteSink } from "@/utils/byte-sink";

import { saveBundle } from "./save-bundle";

const toaster = vi.hoisted(() => ({
  create: vi.fn(() => "toast"),
  update: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("@/components/ui/toaster", () => ({ toaster }));
vi.mock("@/desktop/window", () => ({ IS_DESKTOP: true }));

const saveFile =
  vi.fn<
    (
      fileName: string,
      type: string,
      write: (sink: ByteSink) => Promise<void>,
    ) => Promise<boolean>
  >();
vi.mock("@/utils/download-blob", () => ({
  saveFile: (...args: Parameters<typeof saveFile>) => saveFile(...args),
}));

/** Runs `write` into a sink that keeps nothing, like a successful save. */
const saveSucceeds = async (
  _fileName: string,
  _type: string,
  write: (sink: ByteSink) => Promise<void>,
) => {
  await write({ write: () => Promise.resolve() });
  return true;
};

const image = (size: number) => ({
  id: `img-${size}`,
  ref: {
    kind: "scryfall" as const,
    uri: "https://example.com/card",
    name: "Card",
    mimeType: "image/png",
  },
  blob: new Blob([new Uint8Array(size)]),
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("saveBundle", () => {
  it("shows progress while writing, then that the file was saved", async () => {
    saveFile.mockImplementation(saveSucceeds);
    const collect = vi.fn(() => ({ images: [image(3000)] }));

    await expect(
      saveBundle("bundle.zip", "Exporting project", collect),
    ).resolves.toBe(true);

    expect(toaster.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: "loading", title: "Exporting project" }),
    );
    expect(toaster.update).toHaveBeenCalledWith("toast", {
      description: "0 B of 2.9 KB",
      meta: { progress: 0, totalProgressAmount: 3000 },
    });
    expect(toaster.update).toHaveBeenLastCalledWith(
      "toast",
      expect.objectContaining({ type: "success", title: "Saved bundle.zip" }),
    );
    expect(toaster.remove).not.toHaveBeenCalled();
  });

  it("collects the files only once a place to save is picked", async () => {
    saveFile.mockResolvedValue(false);
    const collect = vi.fn(() => ({ images: [] }));

    await expect(
      saveBundle("bundle.zip", "Exporting project", collect),
    ).resolves.toBe(false);

    expect(collect).not.toHaveBeenCalled();
    expect(toaster.create).not.toHaveBeenCalled();
  });

  it("takes the progress toast away when the save fails", async () => {
    saveFile.mockImplementation(async (_fileName, _type, write) => {
      await write({ write: () => Promise.reject(new Error("disk full")) });
      return true;
    });

    await expect(
      saveBundle("bundle.zip", "Exporting project", () => ({
        images: [image(10)],
      })),
    ).rejects.toThrow("disk full");

    expect(toaster.remove).toHaveBeenCalledWith("toast");
  });
});
