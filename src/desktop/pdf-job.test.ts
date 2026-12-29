import { beforeEach, describe, expect, it, vi } from "vitest";

import { PdfUserError } from "@/utils/pdf-user-error";

import { DISK_FULL, FILE_IN_USE, FOLDER_DENIED } from "./io-error";
import { createDesktopPdfSink } from "./pdf-job";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    onmessage: unknown;
  },
}));

vi.mock("@/utils/pdf-output/attach-manifest", () => ({
  buildManifestHead: () => Promise.resolve(new Uint8Array([0])),
}));

/** The native side, failing `failing` with `rejection`. */
const nativeSide = (failing: string, rejection: string) => {
  invoke.mockImplementation((command: string) => {
    // Tauri rejects with the command's error string, not an Error.
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    if (command === failing) return Promise.reject(rejection);
    if (command === "pdf_job_start") return Promise.resolve(3);
    return Promise.resolve(true);
  });
};

const finish = () =>
  createDesktopPdfSink().finish({
    manifest: {} as never,
    fileName: "cards.pdf",
    pageCount: 1,
  });

describe("createDesktopPdfSink", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("says the computer's disk is full when a page can't be kept", async () => {
    nativeSide("pdf_job_add_part", DISK_FULL);

    const added = createDesktopPdfSink().addPage(0, new Uint8Array([1]));

    await expect(added).rejects.toBeInstanceOf(PdfUserError);
    await expect(added).rejects.toThrow(/computer's disk is full/);
  });

  it("says the computer's disk is full when the job can't start", async () => {
    nativeSide("pdf_job_start", DISK_FULL);

    await expect(
      createDesktopPdfSink().addPage(0, new Uint8Array([1])),
    ).rejects.toThrow(/computer's disk is full/);
  });

  it("says the disk saved to is full when the PDF can't be written", async () => {
    nativeSide("pdf_job_finish", DISK_FULL);

    await expect(finish()).rejects.toThrow(
      /disk you're saving the PDF to is full/,
    );
  });

  it("says to save elsewhere when the folder can't be written to", async () => {
    nativeSide("pdf_job_finish", FOLDER_DENIED);

    const finished = finish();
    await expect(finished).rejects.toBeInstanceOf(PdfUserError);
    await expect(finished).rejects.toThrow(/save it somewhere else/i);
  });

  it("says to close the file when it can't be replaced", async () => {
    nativeSide("pdf_job_finish", FILE_IN_USE);

    const finished = finish();
    await expect(finished).rejects.toBeInstanceOf(PdfUserError);
    await expect(finished).rejects.toThrow(/open in another program/);
  });

  it("passes other failures on as they came", async () => {
    nativeSide("pdf_job_add_part", "access is denied (os error 5)");

    await expect(
      createDesktopPdfSink().addPage(0, new Uint8Array([1])),
    ).rejects.toBe("access is denied (os error 5)");
  });
});
