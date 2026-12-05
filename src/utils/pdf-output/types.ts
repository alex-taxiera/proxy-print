import type { PdfManifest } from "@/utils/pdf-manifest/schema";

export type PdfFinishOptions = {
  manifest: PdfManifest;
  fileName: string;
  pageCount: number;
  /** Pages written so far, where the sink can tell. */
  onProgress?: (written: number, total: number) => void;
};

/**
 * Where generated pages go: each worker's one-page PDF is handed over as it
 * is made, and `finish` turns them into the file the user keeps.
 */
export type PdfSink = {
  /** One generated page; `index` counts from 0. */
  addPage(index: number, page: Blob): Promise<void>;
  /**
   * Writes the document. Resolves once it is saved, or the user cancelled
   * the save dialog.
   */
  finish(options: PdfFinishOptions): Promise<void>;
  /** Drops whatever was handed over. Safe to call more than once. */
  cancel(): void;
};
