import * as Sentry from "@sentry/react";
import { Channel, invoke } from "@tauri-apps/api/core";

import { buildManifestHead } from "@/utils/pdf-output/attach-manifest";
import type { PdfSink } from "@/utils/pdf-output/types";
import { PdfUserError } from "@/utils/pdf-user-error";

import { saveFailure, type SaveFailure } from "./io-error";

const SMALLER_PDF =
  "make the PDF smaller: lower Max DPI, turn on JPG conversion, or print fewer pages at once";

/** The pages wait in the app's cache, on the computer's own disk. */
const PAGES_DISK_FULL = `Your computer's disk is full. Print My Proxy keeps the PDF's pages there while it makes the PDF. Free some space, or ${SMALLER_PDF}.`;

/** Saving the merged PDF where the user picked. */
const SAVE_FAILURES: Record<SaveFailure, string> = {
  "disk full": `The disk you're saving the PDF to is full. Free some space, save it to a different drive, or ${SMALLER_PDF}.`,
  "folder denied":
    "Your computer didn't let Print My Proxy save to that folder. It may be read-only or protected, as Windows protects Documents and Desktop when Controlled folder access is on. Save it somewhere else, such as Downloads.",
  "file in use":
    "Your computer wouldn't let the PDF replace the file you picked. If that file is open in another program, such as a PDF viewer, close it and try again, or save under a different name.",
};

/**
 * Says what to do when the native side failed in a way the user can act on;
 * passes any other failure on.
 */
const explain =
  (messages: Partial<Record<SaveFailure, string>>) =>
  (error: unknown): never => {
    const failure = saveFailure(error);
    const message = failure && messages[failure];
    if (message) throw new PdfUserError(message, { cause: error });
    throw error;
  };

/**
 * PDF export on desktop (`src-tauri/src/pdf_job.rs`). Each page goes to the
 * native side as soon as it is made, and is merged there into one file
 * written straight to disk, so the webview never holds the whole PDF and
 * there is no size limit and no splitting.
 */
export const createDesktopPdfSink = (): PdfSink => {
  const job = invoke<number>("pdf_job_start").catch(
    explain({ "disk full": PAGES_DISK_FULL }),
  );
  // Catch here so an early failure isn't unhandled; every use awaits `job`.
  job.catch(() => undefined);
  const sends: Promise<void>[] = [];

  const sendPart = async (part: string, bytes: Uint8Array) =>
    invoke<void>("pdf_job_add_part", bytes, {
      headers: { "x-pdf-job": String(await job), "x-pdf-part": part },
    }).catch(explain({ "disk full": PAGES_DISK_FULL }));

  return {
    addPage: (index, page) => {
      const send = sendPart(String(index), page);
      // finish() reports a failed send itself, through its caller.
      sends.push(send.catch(() => undefined));
      return send;
    },

    finish: async ({ manifest, fileName, pageCount, onProgress }) => {
      await Promise.all(sends);
      await sendPart("head", await buildManifestHead(manifest));

      const progress = new Channel<{ written: number; total: number }>();
      progress.onmessage = ({ written, total }) => onProgress?.(written, total);

      await Sentry.startSpan(
        {
          name: "desktop.pdf-merge",
          op: "file.write",
          attributes: { "pdf.pages": pageCount },
        },
        async () =>
          invoke<boolean>("pdf_job_finish", {
            job: await job,
            fileName,
            pageCount,
            onProgress: progress,
          }).catch(explain(SAVE_FAILURES)),
      );
    },

    cancel: () => {
      void job
        .then((id) => invoke("pdf_job_cancel", { job: id }))
        .catch(() => undefined);
    },
  };
};
