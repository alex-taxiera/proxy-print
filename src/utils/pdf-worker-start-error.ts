import { PdfUserError } from "@/utils/pdf-user-error";

/**
 * The error for a PDF worker that still wouldn't start after its retries.
 *
 * If the site didn't answer when asked whether this page is out of date, the
 * device is offline or its connection dropped, and the browser couldn't fetch
 * the worker script (see `public/_headers`). That's for the user to fix.
 *
 * If another worker in the same export has loaded (every worker says so as
 * soon as its script runs), the worker script loads and runs here, so this
 * one failing is the device, not the code: the browser couldn't spare a
 * thread or the memory for it. That's for the user to work around too.
 *
 * Otherwise the script itself may be broken, so it stays a plain Error and
 * reaches Sentry.
 */
export const workerStartError = (
  workerIndex: number,
  {
    anotherWorkerStarted,
    offline,
  }: { anotherWorkerStarted: boolean; offline: boolean },
): Error => {
  if (offline) {
    return new PdfUserError(
      "Your browser couldn't load the PDF builder because the internet connection dropped. Check your connection, then try again.",
    );
  }
  if (anotherWorkerStarted) {
    return new PdfUserError(
      "Your browser couldn't start part of the PDF builder partway through, which usually means the internet connection dropped or the device is short of memory. Check your connection and close other tabs and apps, then try again.",
    );
  }
  return new Error(`PDF Worker ${String(workerIndex)} failed to start`);
};
