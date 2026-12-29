import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  set: vi.fn<(name: string, value: unknown) => Promise<void>>(),
  removeExportFiles: vi.fn(() => Promise.resolve()),
  toast: vi.fn(),
  capture: vi.fn(),
  dropUnreadableFiles: vi.fn((value: unknown) =>
    Promise.resolve({ value, dropped: 0 }),
  ),
}));
vi.mock("idb-keyval", () => ({ set: mocks.set }));
vi.mock("@/utils/pdf-output/file-targets", () => ({
  removeExportFiles: mocks.removeExportFiles,
}));
vi.mock("@/components/ui/toaster", () => ({
  toaster: { create: mocks.toast },
}));
vi.mock("@sentry/react", () => ({ captureException: mocks.capture }));
vi.mock("@/utils/drop-unreadable-files", () => ({
  dropUnreadableFiles: mocks.dropUnreadableFiles,
}));

const quotaError = () => new DOMException("", "QuotaExceededError");

// The module keeps its warn-once state, so each test gets a fresh copy.
const load = async () => {
  vi.resetModules();
  return (await import("./write-settings")).writeSettings;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("writeSettings", () => {
  it("writes the value", async () => {
    const writeSettings = await load();
    mocks.set.mockResolvedValue();

    await writeSettings("key", { a: 1 });

    expect(mocks.set).toHaveBeenCalledWith("key", { a: 1 });
    expect(mocks.removeExportFiles).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("frees the space a PDF export left behind when storage is full", async () => {
    const writeSettings = await load();
    mocks.set.mockRejectedValueOnce(quotaError()).mockResolvedValueOnce();

    await writeSettings("key", { a: 1 });

    expect(mocks.removeExportFiles).toHaveBeenCalledOnce();
    expect(mocks.set).toHaveBeenCalledTimes(2);
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it("tells the user once, and reports once, when storage stays full", async () => {
    const writeSettings = await load();
    mocks.set.mockRejectedValue(quotaError());

    await writeSettings("key", { a: 1 });
    await writeSettings("key", { a: 2 });

    expect(mocks.toast).toHaveBeenCalledOnce();
    expect(mocks.toast.mock.calls[0][0]).toMatchObject({
      type: "error",
      title: "Couldn't save your settings",
    });
    expect(mocks.capture).toHaveBeenCalledOnce();
  });

  it("warns again after a write has worked in between", async () => {
    const writeSettings = await load();
    mocks.set
      .mockRejectedValueOnce(quotaError())
      .mockRejectedValueOnce(quotaError())
      .mockResolvedValueOnce()
      .mockRejectedValue(quotaError());

    await writeSettings("key", 1);
    await writeSettings("key", 2);
    await writeSettings("key", 3);

    expect(mocks.toast).toHaveBeenCalledTimes(2);
  });

  it("drops unreadable images rather than lose the rest", async () => {
    const writeSettings = await load();
    const unreadable = new DOMException("", "NotReadableError");
    mocks.set.mockRejectedValueOnce(unreadable).mockResolvedValueOnce();
    mocks.dropUnreadableFiles.mockResolvedValueOnce({
      value: { a: null },
      dropped: 1,
    });

    await writeSettings("key", { a: "image" });

    expect(mocks.removeExportFiles).not.toHaveBeenCalled();
    expect(mocks.set).toHaveBeenLastCalledWith("key", { a: null });
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("reports other failures without the storage warning", async () => {
    const writeSettings = await load();
    mocks.set.mockRejectedValue(new DOMException("", "UnknownError"));

    await writeSettings("key", 1);

    expect(mocks.toast).not.toHaveBeenCalled();
    expect(mocks.capture).toHaveBeenCalledOnce();
  });

  it.each([
    ["no error", null],
    ["an AbortError", new DOMException("", "AbortError")],
  ])("tries again when the write is aborted with %s", async (_, abort) => {
    const writeSettings = await load();
    mocks.set.mockRejectedValueOnce(abort).mockResolvedValueOnce();

    await writeSettings("key", { a: 1 });

    expect(mocks.set).toHaveBeenCalledTimes(2);
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it("saves again when Safari deleted the database under the connection", async () => {
    const writeSettings = await load();
    mocks.set
      .mockRejectedValueOnce(
        new DOMException(
          "Database deleted by request of the user",
          "UnknownError",
        ),
      )
      .mockResolvedValueOnce();

    await writeSettings("key", { a: 1 });

    expect(mocks.set).toHaveBeenCalledTimes(2);
    expect(mocks.set).toHaveBeenLastCalledWith("key", { a: 1 });
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it("reports an abort without an error as an Error that says so", async () => {
    const writeSettings = await load();
    mocks.set.mockRejectedValue(null);

    await writeSettings("key", 1);

    expect(mocks.set).toHaveBeenCalledTimes(2);
    const [reported] = mocks.capture.mock.calls[0] as [unknown];
    expect(reported).toBeInstanceOf(Error);
    expect((reported as Error).message).toMatch(/aborted/);
  });
});
