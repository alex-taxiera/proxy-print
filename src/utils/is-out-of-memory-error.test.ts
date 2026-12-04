import { describe, expect, it } from "vitest";

import { isOutOfMemoryError } from "./is-out-of-memory-error";

describe("isOutOfMemoryError", () => {
  it.each([
    new RangeError("Array buffer allocation failed"),
    new RangeError("Cannot allocate a buffer of this size"),
    new RangeError(
      "Failed to execute 'getImageData' on 'CanvasRenderingContext2D': Out of memory at ImageData creation",
    ),
    Object.assign(new Error("No error message"), {
      name: "NS_ERROR_OUT_OF_MEMORY",
    }),
    '[Exception... "Out of Memory"  nsresult: "0x8007000e (NS_ERROR_OUT_OF_MEMORY)"]',
    { name: "NS_ERROR_OUT_OF_MEMORY", message: "" },
  ])("recognises %s", (error) => {
    expect(isOutOfMemoryError(error)).toBe(true);
  });

  it.each([
    new Error("PDF error during addImage: Invalid image position"),
    new TypeError("Failed to fetch"),
    undefined,
    null,
  ])("ignores %s", (error) => {
    expect(isOutOfMemoryError(error)).toBe(false);
  });
});
