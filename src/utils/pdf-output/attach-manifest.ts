import { PDFDocument } from "pdf-lib";

import {
  PDF_MANIFEST_FILENAME,
  type PdfManifest,
} from "@/utils/pdf-manifest/schema";

/**
 * Embed the layout manifest for pages [start, end) so re-importing this PDF
 * restores the project exactly (see utils/pdf-manifest).
 */
export async function attachManifest(
  pdf: PDFDocument,
  manifest: PdfManifest,
  start: number,
  end: number,
) {
  const chunk: PdfManifest = {
    ...manifest,
    pages: manifest.pages.slice(start, end),
  };
  await pdf.attach(
    new TextEncoder().encode(JSON.stringify(chunk)),
    PDF_MANIFEST_FILENAME,
    {
      mimeType: "application/json",
      description: "Print My Proxy layout, used to re-import this PDF",
    },
  );
}

/**
 * A PDF without pages that carries the whole manifest. The desktop merge
 * takes its catalog entries (the attachment) for the document it writes.
 */
export async function buildManifestHead(manifest: PdfManifest) {
  const pdf = await PDFDocument.create();
  await attachManifest(pdf, manifest, 0, manifest.pages.length);
  return pdf.save();
}
