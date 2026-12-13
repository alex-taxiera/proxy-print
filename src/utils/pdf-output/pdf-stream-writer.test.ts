import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
} from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";

import { readPdfManifest } from "@/utils/pdf-import/read-pdf-metadata";
import {
  PDF_MANIFEST_FORMAT,
  PDF_MANIFEST_VERSION,
  type PdfManifest,
} from "@/utils/pdf-manifest/schema";

import { buildManifestHead } from "./attach-manifest";
import { PdfStreamWriter, type ByteSink } from "./pdf-stream-writer";

// A 2x2 RGB PNG; each page draws it, as the workers draw card images.
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP4z8DAAMIM/////w8AH+4F+7C4l8kAAAAASUVORK5CYII=",
  ),
  (c) => c.charCodeAt(0),
);

/** A one-page PDF as a worker makes it, with an image and some text. */
const makePage = async (width: number, height: number, label: string) => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([width, height]);
  const image = await doc.embedPng(PNG);
  page.drawImage(image, { x: 10, y: 10, width: 50, height: 50 });
  page.drawText(label, { x: 10, y: 80, size: 12 });
  return doc.save();
};

const manifest = (pages: number): PdfManifest => ({
  format: PDF_MANIFEST_FORMAT,
  formatVersion: PDF_MANIFEST_VERSION,
  cardSizeMm: { w: 63, h: 88 },
  defaultCardBack: null,
  slots: [],
  pages: Array.from({ length: pages }, () => ({
    pageType: "front" as const,
    items: [{ slot: 0, face: "front" as const }],
  })),
});

/** Collects what the writer sends, copying it as a file would. */
const memorySink = () => {
  const chunks: Uint8Array[] = [];
  const sink: ByteSink = {
    write: (bytes) => {
      chunks.push(bytes.slice());
      return Promise.resolve();
    },
  };
  const bytes = () => {
    const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  };
  return { sink, bytes, chunks };
};

const merge = async (parts: Uint8Array[], pageCount: number) => {
  const { sink, bytes } = memorySink();
  const writer = new PdfStreamWriter(sink);
  for (const part of parts) await writer.addDocument(part);
  await writer.finish(await buildManifestHead(manifest(pageCount)));
  return bytes();
};

describe("PdfStreamWriter", () => {
  it("merges pages in order, with their images", async () => {
    const parts = [
      await makePage(612, 792, "one"),
      await makePage(792, 612, "two"),
      await makePage(595, 842, "three"),
    ];
    const out = await merge(parts, 3);

    const doc = await PDFDocument.load(out);
    expect(doc.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([
      [612, 792],
      [792, 612],
      [595, 842],
    ]);
    for (const page of doc.getPages()) {
      const xObjects = page.node.Resources()?.lookup(PDFName.of("XObject"));
      expect(xObjects).toBeInstanceOf(PDFDict);
      const [image] = (xObjects as PDFDict).values();
      const stream = doc.context.lookup(image);
      expect(stream).toBeInstanceOf(PDFRawStream);
      expect((stream as PDFRawStream).dict.get(PDFName.of("Subtype"))).toBe(
        PDFName.of("Image"),
      );
    }
  });

  it("reads back in pdf.js, manifest included", async () => {
    const parts = [
      await makePage(612, 792, "one"),
      await makePage(612, 792, "two"),
    ];
    const out = await merge(parts, 2);

    const task = getDocument({ data: out, verbosity: 0 });
    const pdf = await task.promise;
    expect(pdf.numPages).toBe(2);
    const text = await (await pdf.getPage(2)).getTextContent();
    expect(text.items.map((item) => ("str" in item ? item.str : ""))).toContain(
      "two",
    );
    expect(await readPdfManifest(pdf)).toEqual(manifest(2));
    await task.destroy();
  });

  it("keeps what a page inherits from its page tree", async () => {
    // Move the MediaBox from the page onto its parent, as some PDFs do.
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 400]);
    page.drawText("inherited", { x: 10, y: 10, size: 12 });
    const mediaBox = page.node.get(PDFName.of("MediaBox"));
    page.node.delete(PDFName.of("MediaBox"));
    doc.catalog.Pages().set(PDFName.of("MediaBox"), mediaBox!);
    const part = await doc.save();

    const out = await PDFDocument.load(await merge([part], 1));
    const box = out.getPage(0).node.get(PDFName.of("MediaBox"));
    expect(box).toBeInstanceOf(PDFArray);
    expect(
      (box as PDFArray).asArray().map((n) => (n as PDFNumber).asNumber()),
    ).toEqual([0, 0, 300, 400]);
  });

  it("sends a large image's bytes on without gathering them", async () => {
    const big = new Uint8Array(5 * 1024 * 1024).fill(7);
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const stream = doc.context.stream(big, { Type: "XObject" });
    page.node.set(PDFName.of("Big"), doc.context.register(stream));
    const part = await doc.save();

    const { sink, chunks, bytes } = memorySink();
    const writer = new PdfStreamWriter(sink);
    await writer.addDocument(part);
    expect(chunks.some((c) => c.length === big.length)).toBe(true);
    await writer.finish(await buildManifestHead(manifest(1)));
    const out = await PDFDocument.load(bytes());
    expect(out.getPageCount()).toBe(1);
  });
});
