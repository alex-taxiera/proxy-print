import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  PDF_MANIFEST_FORMAT,
  PDF_MANIFEST_VERSION,
  type PdfManifest,
} from "@/utils/pdf-manifest/schema";
import { PdfUserError } from "@/utils/pdf-user-error";

const download = vi.hoisted(() => ({
  blob: vi.fn<(blob: Blob, fileName: string) => Promise<boolean>>(() =>
    Promise.resolve(true),
  ),
}));
vi.mock("@/utils/download-blob", () => ({ downloadBlob: download.blob }));

const { createWebPdfSink } = await import("./web-sink");

const manifest: PdfManifest = {
  format: PDF_MANIFEST_FORMAT,
  formatVersion: PDF_MANIFEST_VERSION,
  cardSizeMm: { w: 63, h: 88 },
  defaultCardBack: null,
  slots: [],
  pages: [],
};

const page = async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 200]);
  return new Uint8Array(await doc.save());
};

const finish = (sink: ReturnType<typeof createWebPdfSink>) =>
  sink.finish({ manifest, fileName: "cards.pdf", pageCount: 1 });

describe("createWebPdfSink", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    download.blob.mockClear();
  });

  it("merges the pages and downloads the PDF", async () => {
    const sink = createWebPdfSink();
    await sink.addPage(0, await page());
    await finish(sink);

    expect(download.blob).toHaveBeenCalledOnce();
    const [blob, fileName] = download.blob.mock.calls[0];
    expect(fileName).toBe("cards.pdf");
    const merged = await PDFDocument.load(await blob.arrayBuffer());
    expect(merged.getPageCount()).toBe(1);
  });

  it.each(["NotReadableError", "NotFoundError"])(
    "explains a page the browser dropped from storage (%s)",
    async (name) => {
      const sink = createWebPdfSink();
      await sink.addPage(0, await page());
      const lost = new DOMException("gone", name);
      vi.spyOn(Blob.prototype, "arrayBuffer").mockRejectedValue(lost);

      const failure = finish(sink);
      await expect(failure).rejects.toBeInstanceOf(PdfUserError);
      await expect(failure).rejects.toMatchObject({ cause: lost });
      expect(download.blob).not.toHaveBeenCalled();
    },
  );

  it("passes on other failures to read a page", async () => {
    const sink = createWebPdfSink();
    await sink.addPage(0, await page());
    const other = new DOMException("nope", "SecurityError");
    vi.spyOn(Blob.prototype, "arrayBuffer").mockRejectedValue(other);

    await expect(finish(sink)).rejects.toBe(other);
  });
});
