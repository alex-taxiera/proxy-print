import { PdfUserError } from "@/utils/pdf-user-error";

/**
 * The error for a PDF worker that still wouldn't start after its retries.
 *
 * If another worker in the same export already answered, the worker script
 * loads and runs here, so this one failing is the browser not sparing it a
 * thread or the memory for one: a low-end phone part-way through a run,
 * say. That's for the user to work around, not a bug to report. If no worker
 * has answered yet, the script itself may be broken, so it stays a plain
 * Error and reaches Sentry.
 */
export const workerStartError = (
  workerIndex: number,
  anotherWorkerStarted: boolean,
): Error =>
  anotherWorkerStarted
    ? new PdfUserError(
        "Your browser stopped starting the parts that build the PDF, which usually means the device is short of memory. Close other tabs and apps, then try again with a lower Max DPI, JPG conversion turned on, or fewer pages at once.",
      )
    : new Error(`PDF Worker ${String(workerIndex)} failed to start`);
