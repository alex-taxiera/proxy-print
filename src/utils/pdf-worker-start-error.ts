import { PdfUserError } from "@/utils/pdf-user-error";

/**
 * The error for a PDF worker that still wouldn't start after its retries.
 *
 * If another worker in the same export already answered, the worker script
 * loads and runs here, so this one failing is the device, not the code: the
 * connection dropped while the browser fetched the script (see
 * `public/_headers`), or the browser couldn't spare a thread or the memory
 * for it. That's for the user to work around, not a bug to report. If no
 * worker has answered yet, the script itself may be broken, so it stays a
 * plain Error and reaches Sentry.
 */
export const workerStartError = (
  workerIndex: number,
  anotherWorkerStarted: boolean,
): Error =>
  anotherWorkerStarted
    ? new PdfUserError(
        "Your browser couldn't start part of the PDF builder partway through, which usually means the internet connection dropped or the device is short of memory. Check your connection and close other tabs and apps, then try again.",
      )
    : new Error(`PDF Worker ${String(workerIndex)} failed to start`);
