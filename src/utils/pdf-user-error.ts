/**
 * A PDF export failure the user can fix themselves (a layout that doesn't
 * fit, a device out of room, say). It is shown to them but not reported to
 * Sentry.
 */
export class PdfUserError extends Error {
  name = "PdfUserError";
}
