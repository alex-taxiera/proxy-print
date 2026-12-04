import { describe, expect, it } from "vitest";

import { isBlobReadable } from "./is-blob-readable";

describe("isBlobReadable", () => {
  it("is true for a blob whose bytes can be read", async () => {
    await expect(isBlobReadable(new Blob(["abc"]))).resolves.toBe(true);
  });

  it("is false when reading fails, as with a lost IndexedDB blob file", async () => {
    const lost = new Blob(["abc"]);
    lost.slice = () =>
      ({
        arrayBuffer: () =>
          Promise.reject(new DOMException("gone", "NotReadableError")),
      }) as unknown as Blob;
    await expect(isBlobReadable(lost)).resolves.toBe(false);
  });
});
