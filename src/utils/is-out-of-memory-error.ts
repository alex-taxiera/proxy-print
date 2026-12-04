const OUT_OF_MEMORY_PATTERNS = [
  /allocation failed/i, // Chrome: "Array buffer allocation failed"
  /cannot allocate/i, // Safari: "Cannot allocate a buffer of this size"
  /out of memory/i, // Chrome canvas, Firefox exceptions
  /NS_ERROR_OUT_OF_MEMORY/, // Firefox
  /could not create basic draw target/i, // Firefox canvas
];

/**
 * Whether an error means the browser ran out of memory (or refused an
 * allocation that size). Browsers word this differently, and Firefox throws
 * some of these as plain objects rather than Errors.
 */
export const isOutOfMemoryError = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) {
    return typeof error === "string" && matches(error);
  }
  const { name, message } = error as { name?: unknown; message?: unknown };
  return (
    (typeof name === "string" && matches(name)) ||
    (typeof message === "string" && matches(message)) ||
    // Firefox's XPCOM exceptions only say what went wrong in toString().
    matches((error as { toString(): string }).toString())
  );
};

const matches = (text: string) =>
  OUT_OF_MEMORY_PATTERNS.some((pattern) => pattern.test(text));
