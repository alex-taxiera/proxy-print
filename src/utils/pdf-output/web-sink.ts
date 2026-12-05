import { PDFDocument } from "pdf-lib";

import { downloadBlob } from "@/utils/download-blob";
import type { PdfManifest } from "@/utils/pdf-manifest/schema";

import { attachManifest } from "./attach-manifest";
import type { PdfSink } from "./types";

async function* mergePDFsBlobs(blobs: Blob[], manifest: PdfManifest) {
  let mergedPdf = await PDFDocument.create();
  // Split the output into chunks. Chrome caps a Blob at 2GB, and pdf-lib's
  // save() needs headroom beyond the page bytes, so stay well under that.
  const maxPdfSize = 1024 * 1024 * 1024;
  let pdfSize = 0;
  // Each blob is one generated page; track which pages are in this chunk.
  let chunkStart = 0;

  for (let i = 0; i < blobs.length; i++) {
    const blob = blobs[i];
    if (pdfSize > 0 && pdfSize + blob.size > maxPdfSize) {
      console.debug("pdf is too large, saving the current pdf");
      await attachManifest(mergedPdf, manifest, chunkStart, i);
      const mergedBytes = await mergedPdf.save();
      yield new Blob([mergedBytes as BlobPart], { type: "application/pdf" });
      mergedPdf = await PDFDocument.create();
      pdfSize = 0;
      chunkStart = i;
    }

    pdfSize += blob.size;
    const arrayBuffer = await blob.arrayBuffer();
    const pdf = await PDFDocument.load(arrayBuffer);
    const pages = await mergedPdf.copyPages(pdf, pdf.getPageIndices());
    pages.forEach((page) => mergedPdf.addPage(page));
  }

  console.debug("saving the final pdf");
  await attachManifest(mergedPdf, manifest, chunkStart, blobs.length);
  const mergedBytes = await mergedPdf.save();
  yield new Blob([mergedBytes as BlobPart], { type: "application/pdf" });
}

/**
 * The browser keeps every page and merges them with pdf-lib, which holds the
 * whole file in memory: past about 1GB it is downloaded in several parts.
 */
export const createWebPdfSink = (): PdfSink => {
  const pages = new Map<number, Blob>();

  return {
    addPage: (index, page) => {
      pages.set(index, page);
      return Promise.resolve();
    },
    finish: async ({ manifest, fileName }) => {
      const blobs = Array.from(pages.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, blob]) => blob);
      pages.clear();
      for await (const blob of mergePDFsBlobs(blobs, manifest)) {
        console.debug("saving pdf", blob);
        // Wait for the write, so "done" means the file is on disk.
        await downloadBlob(blob, fileName);
      }
    },
    cancel: () => pages.clear(),
  };
};
