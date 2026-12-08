import { createDesktopPdfSink } from "@/desktop/pdf-job";
import { IS_DESKTOP } from "@/desktop/window";

import { createStreamingPdfSink } from "./stream-sink";
import type { PdfSink } from "./types";

export type { PdfSink } from "./types";
export { removeExportFiles } from "./file-targets";

/**
 * Where this export's pages go: the native side on desktop; on the web, a
 * file on disk where the browser allows, else memory. Call it in the click
 * that starts the export: on the web it opens the save picker.
 */
export const createPdfSink = (fileName: string): PdfSink =>
  IS_DESKTOP ? createDesktopPdfSink() : createStreamingPdfSink(fileName);
