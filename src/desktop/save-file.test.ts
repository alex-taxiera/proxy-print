import { beforeEach, describe, expect, it, vi } from "vitest";

import { saveBlobToDisk, saveToDisk } from "./save-file";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke }));

/** The native side: a file opened as id 7, whose writes are recorded. */
const nativeSide = ({ cancel = false } = {}) => {
  const written: Uint8Array[] = [];
  invoke.mockImplementation((command: string, args: unknown) => {
    if (command === "save_file_open") return Promise.resolve(cancel ? null : 7);
    if (command === "save_file_write") written.push(args as Uint8Array);
    return Promise.resolve();
  });
  const calls = () => invoke.mock.calls.map(([command]) => command as string);
  return { written, calls };
};

describe("saveToDisk", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("asks where to save, streams the writes, then closes the file", async () => {
    const native = nativeSide();

    const saved = await saveToDisk("bundle.zip", async (sink) => {
      await sink.write(new Uint8Array([1, 2]));
      await sink.write(new Uint8Array([3]));
    });

    expect(saved).toBe(true);
    expect(invoke).toHaveBeenCalledWith("save_file_open", {
      fileName: "bundle.zip",
    });
    expect(native.written).toEqual([
      new Uint8Array([1, 2]),
      new Uint8Array([3]),
    ]);
    expect(invoke).toHaveBeenCalledWith("save_file_write", expect.anything(), {
      headers: { "x-save-file": "7" },
    });
    expect(native.calls().at(-1)).toBe("save_file_close");
  });

  it("sends a write too large for one IPC call in slices", async () => {
    const native = nativeSide();
    const bytes = new Uint8Array(40 * 1024 * 1024);
    bytes[0] = 1;
    bytes[bytes.length - 1] = 2;

    expect(await saveToDisk("big.zip", (sink) => sink.write(bytes))).toBe(true);

    const sizes = native.written.map((slice) => slice.length);
    expect(sizes).toEqual([16, 16, 8].map((mb) => mb * 1024 * 1024));
    expect(native.written[0][0]).toBe(1);
    expect(native.written.at(-1)!.at(-1)).toBe(2);
  });

  it("doesn't make the file when the user cancels the dialog", async () => {
    const native = nativeSide({ cancel: true });
    const write = vi.fn();

    expect(await saveToDisk("bundle.zip", write)).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(native.calls()).toEqual(["save_file_open"]);
  });

  it("drops the file when making it fails", async () => {
    const native = nativeSide();

    await expect(
      saveToDisk("bundle.zip", async (sink) => {
        await sink.write(new Uint8Array([1]));
        throw new Error("image unreadable");
      }),
    ).rejects.toThrow("image unreadable");
    expect(native.calls()).toEqual([
      "save_file_open",
      "save_file_write",
      "save_file_abort",
    ]);
  });

  it("shows one save dialog at a time", async () => {
    nativeSide();
    let release!: () => void;
    const first = saveToDisk(
      "a.zip",
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    const second = saveToDisk("b.zip", async () => {});

    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("save_file_open", {
        fileName: "a.zip",
      }),
    );
    expect(invoke).not.toHaveBeenCalledWith("save_file_open", {
      fileName: "b.zip",
    });
    release();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
  });
});

describe("saveBlobToDisk", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("sends a Blob in a few large writes, not one per stream chunk", async () => {
    const native = nativeSide();
    const blob = new Blob([new Uint8Array(9 * 1024 * 1024).fill(5)]);

    expect(await saveBlobToDisk(blob, "image.png")).toBe(true);

    const sizes = native.written.map((bytes) => bytes.length);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(blob.size);
    expect(sizes.length).toBeLessThanOrEqual(3);
  });
});
