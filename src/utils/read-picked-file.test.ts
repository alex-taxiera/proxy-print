import { describe, expect, it, vi } from "vitest";

import { createFileHash } from "./create-file-hash";
import { isBlobReadable } from "./is-blob-readable";
import {
  BrowserStorageFullError,
  PickedFileUnreadableError,
  readPickedBytes,
  readPickedFile,
} from "./read-picked-file";

vi.mock("./is-blob-readable", { spy: true });

/** A picked file whose reads fail as a browser's do once it is gone. */
const goneFile = (name: string, error: Error) => {
  const file = new File(["card art"], name);
  file.arrayBuffer = () => Promise.reject(error);
  return file;
};

describe("readPickedFile", () => {
  it("copies the file and hashes its contents", async () => {
    const picked = new File(["card art"], "card.png", {
      type: "image/png",
      lastModified: 1234,
    });

    const { file, hash } = await readPickedFile(picked);

    expect(file).not.toBe(picked);
    expect(file.name).toBe("card.png");
    expect(file.type).toBe("image/png");
    expect(file.lastModified).toBe(1234);
    expect(await file.text()).toBe("card art");
    expect(hash).toBe(await createFileHash(picked));
  });

  it("says a picked file that has gone can't be read", async () => {
    const picked = goneFile(
      "card.png",
      new DOMException("A requested file…", "NotFoundError"),
    );

    const read = readPickedFile(picked);

    await expect(read).rejects.toBeInstanceOf(PickedFileUnreadableError);
    await expect(read).rejects.toThrow(/card\.png couldn't be read/);
  });

  it("says the browser had no room when its copy can't be read", async () => {
    // As Chrome's copy reads once its Blob store is full.
    vi.mocked(isBlobReadable).mockResolvedValueOnce(false);

    const read = readPickedFile(new File(["card art"], "card.png"));

    await expect(read).rejects.toBeInstanceOf(BrowserStorageFullError);
    await expect(read).rejects.toThrow(/no room left to keep card\.png/);
  });
});

describe("readPickedBytes", () => {
  it.each(["NotFoundError", "NotReadableError", "AbortError"])(
    "turns a %s into a PickedFileUnreadableError",
    async (name) => {
      const cause = new DOMException("gone", name);

      const error = await readPickedBytes(goneFile("base.pdf", cause)).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(PickedFileUnreadableError);
      expect((error as Error).cause).toBe(cause);
    },
  );

  it("passes other failures on", async () => {
    const cause = new DOMException("denied", "NotAllowedError");

    await expect(readPickedBytes(goneFile("base.pdf", cause))).rejects.toBe(
      cause,
    );
  });
});
