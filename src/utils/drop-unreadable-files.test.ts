import { describe, expect, it } from "vitest";

import { dropUnreadableFiles } from "./drop-unreadable-files";

const lostFile = (name: string) => {
  const file = new File(["abc"], name);
  file.slice = () =>
    ({
      arrayBuffer: () =>
        Promise.reject(new DOMException("gone", "NotReadableError")),
    }) as unknown as Blob;
  return file;
};

describe("dropUnreadableFiles", () => {
  it("replaces local images whose files can't be read with null", async () => {
    const good = { file: new File(["abc"], "good.png"), hash: "a" };
    const lost = { file: lostFile("lost.png"), hash: "b" };
    const bytes = new Uint8Array([1, 2, 3]);

    const { value, dropped } = await dropUnreadableFiles({
      settings: { maxDpi: 800 },
      basePdfs: { one: { bytes } },
      defaultCardBack: lost,
      presets: { saved: { defaultCardBack: good } },
      projects: {
        deck: {
          slots: [
            { front: good, back: lost },
            { front: { id: "drive", name: "Card" }, back: null },
          ],
        },
      },
    });

    expect(dropped).toBe(2);
    expect(value).toEqual({
      settings: { maxDpi: 800 },
      basePdfs: { one: { bytes } },
      defaultCardBack: null,
      presets: { saved: { defaultCardBack: good } },
      projects: {
        deck: {
          slots: [
            { front: good, back: null },
            { front: { id: "drive", name: "Card" }, back: null },
          ],
        },
      },
    });
    expect(value.presets.saved.defaultCardBack.file).toBe(good.file);
    expect(value.basePdfs.one.bytes).toBe(bytes);
  });

  it("drops nothing when every file can be read", async () => {
    const card = { file: new File(["abc"], "card.png"), hash: "a" };
    const { value, dropped } = await dropUnreadableFiles({
      defaultCardBack: card,
    });
    expect(dropped).toBe(0);
    expect(value.defaultCardBack).toEqual(card);
  });
});
