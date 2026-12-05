import * as Sentry from "@sentry/react";
import { Channel, invoke } from "@tauri-apps/api/core";

import { buildManifestHead } from "@/utils/pdf-output/attach-manifest";
import type { PdfSink } from "@/utils/pdf-output/types";

/**
 * PDF export on desktop (`src-tauri/src/pdf_job.rs`). Each page goes to the
 * native side as soon as it is made, and is merged there into one file
 * written straight to disk, so the webview never holds the whole PDF and
 * there is no size limit and no splitting.
 */
export const createDesktopPdfSink = (): PdfSink => {
  const job = invoke<number>("pdf_job_start");
  // Catch here so an early failure isn't unhandled; every use awaits `job`.
  job.catch(() => undefined);
  const sends: Promise<void>[] = [];

  const sendPart = async (part: string, bytes: Uint8Array) =>
    invoke<void>("pdf_job_add_part", bytes, {
      headers: { "x-pdf-job": String(await job), "x-pdf-part": part },
    });

  return {
    addPage: (index, page) => {
      const send = page
        .arrayBuffer()
        .then((buffer) => sendPart(String(index), new Uint8Array(buffer)));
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
          }),
      );
    },

    cancel: () => {
      void job
        .then((id) => invoke("pdf_job_cancel", { job: id }))
        .catch(() => undefined);
    },
  };
};
