import { PDFDocument } from "pdf-lib";

import { downloadBlob } from "@/utils/download-blob";
import type { PdfManifest } from "@/utils/pdf-manifest/schema";
import { PdfUserError } from "@/utils/pdf-user-error";

import { attachManifest } from "./attach-manifest";
import type { PdfSink } from "./types";

/**
 * A generated page's bytes, read back from the Blob it was kept in. Safari
 * keeps large Blobs in files of its own and drops them when the device runs
 * low on space; reading one then fails with `NotReadableError` ("The I/O read
 * operation failed.") or `NotFoundError` ("The object can not be found
 * here."). That's the device, not a bug, so say what to do about it.
 */
const readPage = async (blob: Blob) => {
  try {
    return await blob.arrayBuffer();
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === "NotReadableError" || error.name === "NotFoundError")
    ) {
      throw new PdfUserError(
        "Your browser lost the PDF's pages from storage before it could put them together, which usually means the device is low on space. Free some up, lower Max DPI or turn on JPG conversion, or print fewer pages at once.",
        { cause: error },
      );
    }
    throw error;
  }
};

async function* mergePDFsBlobs(blobs: Blob[], manifest: PdfManifest) {
  let mergedPdf = await PDFDocument.create();
  // Split the output into chunks. pdf-lib holds a chunk's pages and then its
  // saved bytes at once, beside the pages still waiting; past about a
  // gigabyte a browser can run out of memory reading the next page. Only
  // browsers that can't write to disk (see file-targets) merge here.
  const maxPdfSize = 512 * 1024 * 1024;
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
    const arrayBuffer = await readPage(blob);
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
 * whole file in memory: past about 512 MB it is downloaded in several parts.
 * Only used where the browser can't write the PDF to disk as it is made.
 */
export const createWebPdfSink = (): PdfSink => {
  const pages = new Map<number, Blob>();

  return {
    addPage: (index, page) => {
      // Kept as Blobs, which the browser can hold outside the page's memory.
      pages.set(index, new Blob([page], { type: "application/pdf" }));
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
