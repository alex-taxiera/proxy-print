import { createDesktopPdfSink } from "@/desktop/pdf-job";
import { IS_DESKTOP } from "@/desktop/window";

import type { PdfSink } from "./types";
import { createWebPdfSink } from "./web-sink";

export type { PdfSink } from "./types";

/** Where this export's pages go: the native side on desktop, memory on the web. */
export const createPdfSink = (): PdfSink =>
  IS_DESKTOP ? createDesktopPdfSink() : createWebPdfSink();
