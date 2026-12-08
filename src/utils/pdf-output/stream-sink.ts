import * as Sentry from "@sentry/react";

import { buildManifestHead } from "./attach-manifest";
import { openFileTarget } from "./file-targets";
import { PdfStreamWriter } from "./pdf-stream-writer";
import type { PdfSink } from "./types";
import { createWebPdfSink } from "./web-sink";

/**
 * A web export written to disk as it is made, where the browser allows (see
 * `file-targets`): each page is appended to the file once the pages before
 * it are in, then dropped, so the browser holds a few pages at a time rather
 * than the whole PDF, and there is no size limit and no splitting. Where the
 * browser can't write to disk, the pages go to the in-memory merge instead.
 *
 * The save picker opens as soon as this is created, so create it in the
 * click that starts the export.
 */
export const createStreamingPdfSink = (fileName: string): PdfSink => {
  const opening = openFileTarget(fileName);
  void opening.then((target) =>
    Sentry.addBreadcrumb({
      category: "pdf",
      message:
        target === null
          ? "PDF save cancelled"
          : `Writing the PDF to ${target?.kind ?? "memory"}`,
    }),
  );
  const pages = new Map<number, Uint8Array<ArrayBuffer>>();
  let next = 0;
  let writer: PdfStreamWriter | null = null;
  let fallback: PdfSink | null = null;
  let cancelled = false;
  // Pages are written one at a time, in order; a failure stays failed.
  let queue: Promise<void> = Promise.resolve();

  const writeReady = async () => {
    const target = await opening;
    if (cancelled || target === null) {
      pages.clear();
      return;
    }
    if (target === undefined) {
      fallback ??= createWebPdfSink();
      for (const [index, page] of pages) await fallback.addPage(index, page);
      pages.clear();
      return;
    }
    writer ??= new PdfStreamWriter(target);
    let page: Uint8Array<ArrayBuffer> | undefined;
    while ((page = pages.get(next))) {
      pages.delete(next);
      await writer.addDocument(page);
      next++;
    }
  };

  return {
    opened: opening.then((target) => target !== null),

    addPage: (index, page) => {
      pages.set(index, page);
      queue = queue.then(writeReady);
      return queue;
    },

    finish: async ({ manifest, fileName, pageCount, onProgress }) => {
      await queue;
      const target = await opening;
      if (target === null || cancelled) return;
      if (fallback) {
        await fallback.finish({ manifest, fileName, pageCount, onProgress });
        return;
      }
      if (!target || !writer || next !== pageCount) {
        throw new Error(
          `Only ${String(next)} of the PDF's ${String(pageCount)} pages were made`,
        );
      }
      const pdf = writer;
      await Sentry.startSpan(
        {
          name: "pdf.stream-finish",
          op: "file.write",
          attributes: { "pdf.pages": pageCount, "pdf.target": target.kind },
        },
        async () => {
          await pdf.finish(await buildManifestHead(manifest));
          await target.close();
        },
      );
      onProgress?.(pageCount, pageCount);
    },

    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      pages.clear();
      fallback?.cancel();
      void opening.then((target) => target?.abort());
    },
  };
};
