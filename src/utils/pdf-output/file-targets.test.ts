import { afterEach, describe, expect, it, vi } from "vitest";

import { PdfUserError } from "@/utils/pdf-user-error";

import { openFileTarget } from "./file-targets";

vi.mock("@/utils/download-blob", () => ({
  downloadBlob: vi.fn(() => Promise.resolve(true)),
}));

/** Site storage whose one file fails its writes and close with `failure`. */
const stubStorage = (failure: DOMException) => {
  const writable = {
    write: vi.fn(() => Promise.reject(failure)),
    close: vi.fn(() => Promise.reject(failure)),
    abort: vi.fn(() => Promise.resolve()),
  };
  const handle = {
    createWritable: vi.fn(() => Promise.resolve(writable)),
    getFile: vi.fn(() => Promise.resolve(new File([], "x.pdf"))),
  };
  const root = {
    keys: async function* () {},
    getFileHandle: vi.fn(() => Promise.resolve(handle)),
    removeEntry: vi.fn(() => Promise.resolve()),
  };
  vi.stubGlobal("navigator", {
    storage: { getDirectory: () => Promise.resolve(root) },
  });
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("openFileTarget in the site's own storage", () => {
  it.each([
    ["NotReadableError", /low on space/],
    ["QuotaExceededError", /bigger than your browser lets this site store/],
  ])("explains a %s as something the user can fix", async (name, message) => {
    stubStorage(new DOMException("The I/O read operation failed.", name));
    const target = await openFileTarget("cards.pdf");
    expect(target?.kind).toBe("opfs");

    const writing = target!.write(new Uint8Array(4));
    await expect(writing).rejects.toBeInstanceOf(PdfUserError);
    await expect(writing).rejects.toThrow(message);
    await expect(target!.close()).rejects.toBeInstanceOf(PdfUserError);
  });

  it("passes on other failures as they are", async () => {
    const failure = new DOMException("Gone", "NotFoundError");
    stubStorage(failure);
    const target = await openFileTarget("cards.pdf");

    await expect(target!.write(new Uint8Array(4))).rejects.toBe(failure);
  });
});

/** A save picker whose file fails its writes and close with `failure`. */
const stubPicker = (failure: DOMException) => {
  const writable = {
    write: vi.fn(() => Promise.reject(failure)),
    close: vi.fn(() => Promise.reject(failure)),
    abort: vi.fn(() => Promise.resolve()),
  };
  const handle = { createWritable: vi.fn(() => Promise.resolve(writable)) };
  vi.stubGlobal("window", {
    showSaveFilePicker: vi.fn(() => Promise.resolve(handle)),
  });
};

describe("openFileTarget in a file the user picked", () => {
  it("explains the file going missing as something the user can fix", async () => {
    stubPicker(
      new DOMException(
        "A requested file or directory could not be found at the time an operation was processed.",
        "NotFoundError",
      ),
    );
    const target = await openFileTarget("cards.pdf");
    expect(target?.kind).toBe("picked");

    const writing = target!.write(new Uint8Array(4));
    await expect(writing).rejects.toBeInstanceOf(PdfUserError);
    await expect(writing).rejects.toThrow(/moved or deleted/);
    await expect(target!.close()).rejects.toBeInstanceOf(PdfUserError);
  });

  it("passes on other failures as they are", async () => {
    const failure = new DOMException("Denied", "NotAllowedError");
    stubPicker(failure);
    const target = await openFileTarget("cards.pdf");

    await expect(target!.write(new Uint8Array(4))).rejects.toBe(failure);
  });
});
