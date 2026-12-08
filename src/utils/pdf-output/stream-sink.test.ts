import { PDFDocument } from "pdf-lib";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  PDF_MANIFEST_FORMAT,
  PDF_MANIFEST_VERSION,
  type PdfManifest,
} from "@/utils/pdf-manifest/schema";

import type { FileTarget } from "./file-targets";
import type { PdfSink } from "./types";

const target = vi.hoisted(() => ({
  open: vi.fn<() => Promise<FileTarget | null | undefined>>(),
}));
vi.mock("./file-targets", () => ({ openFileTarget: target.open }));

const memory = vi.hoisted(() => ({
  sink: {
    addPage: vi.fn(() => Promise.resolve()),
    finish: vi.fn(() => Promise.resolve()),
    cancel: vi.fn(),
  } satisfies PdfSink,
}));
vi.mock("./web-sink", () => ({ createWebPdfSink: () => memory.sink }));

const { createStreamingPdfSink } = await import("./stream-sink");

const manifest: PdfManifest = {
  format: PDF_MANIFEST_FORMAT,
  formatVersion: PDF_MANIFEST_VERSION,
  cardSizeMm: { w: 63, h: 88 },
  defaultCardBack: null,
  slots: [],
  pages: [],
};

/** A one-page PDF, told apart by its width. */
const page = async (width: number) => {
  const doc = await PDFDocument.create();
  doc.addPage([width, 100]);
  return (await doc.save()) as Uint8Array<ArrayBuffer>;
};

const fileTarget = () => {
  const chunks: Uint8Array[] = [];
  const write = vi.fn((bytes: Uint8Array<ArrayBuffer>) => {
    chunks.push(bytes.slice());
    return Promise.resolve();
  });
  const close = vi.fn(() => Promise.resolve());
  const abort = vi.fn(() => Promise.resolve());
  const file: FileTarget = { kind: "picked", write, close, abort };
  const read = () =>
    PDFDocument.load(
      new Uint8Array(
        chunks.reduce<number[]>((all, c) => all.concat(Array.from(c)), []),
      ),
    );
  return { file, read, write, close, abort };
};

const finish = (sink: PdfSink, pageCount: number) =>
  sink.finish({ manifest, fileName: "x.pdf", pageCount });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createStreamingPdfSink", () => {
  it("writes pages in index order, however they arrive", async () => {
    const { file, read, close } = fileTarget();
    target.open.mockResolvedValue(file);
    const sink = createStreamingPdfSink("x.pdf");

    await sink.addPage(2, await page(300));
    await sink.addPage(0, await page(100));
    await sink.addPage(1, await page(200));
    await finish(sink, 3);

    expect(close).toHaveBeenCalledOnce();
    const doc = await read();
    expect(doc.getPages().map((p) => p.getWidth())).toEqual([100, 200, 300]);
    expect(await sink.opened).toBe(true);
  });

  it("reports a cancelled picker and writes nothing", async () => {
    target.open.mockResolvedValue(null);
    const sink = createStreamingPdfSink("x.pdf");

    expect(await sink.opened).toBe(false);
    await sink.addPage(0, await page(100));
    await finish(sink, 1);
    expect(memory.sink.addPage).not.toHaveBeenCalled();
  });

  it("merges in memory where the browser can't write to disk", async () => {
    target.open.mockResolvedValue(undefined);
    const sink = createStreamingPdfSink("x.pdf");
    const first = await page(100);
    const second = await page(200);

    await sink.addPage(1, second);
    await sink.addPage(0, first);
    await finish(sink, 2);

    expect(memory.sink.addPage).toHaveBeenCalledWith(1, second);
    expect(memory.sink.addPage).toHaveBeenCalledWith(0, first);
    expect(memory.sink.finish).toHaveBeenCalledOnce();
    expect(await sink.opened).toBe(true);
  });

  it("fails if a page never arrived, and doesn't complete the file", async () => {
    const { file, close } = fileTarget();
    target.open.mockResolvedValue(file);
    const sink = createStreamingPdfSink("x.pdf");

    await sink.addPage(0, await page(100));
    await sink.addPage(2, await page(300));
    await expect(finish(sink, 3)).rejects.toThrow("Only 1 of the PDF's 3");
    expect(close).not.toHaveBeenCalled();
  });

  it("aborts the file when cancelled", async () => {
    const { file, close, abort } = fileTarget();
    target.open.mockResolvedValue(file);
    const sink = createStreamingPdfSink("x.pdf");

    await sink.addPage(0, await page(100));
    sink.cancel();
    await vi.waitFor(() => expect(abort).toHaveBeenCalledOnce());
    await finish(sink, 1);
    expect(close).not.toHaveBeenCalled();
  });

  it("fails, and doesn't complete the file, when a write fails", async () => {
    const { file, close, write } = fileTarget();
    write.mockRejectedValue(new Error("disk full"));
    target.open.mockResolvedValue(file);
    const sink = createStreamingPdfSink("x.pdf");

    // Small writes are gathered, so the failure may only surface at the end.
    await sink.addPage(0, await page(100)).catch(() => undefined);
    await expect(finish(sink, 1)).rejects.toThrow("disk full");
    expect(close).not.toHaveBeenCalled();
  });
});
