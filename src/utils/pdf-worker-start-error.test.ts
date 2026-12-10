import { describe, expect, it } from "vitest";

import { PdfUserError } from "@/utils/pdf-user-error";

import { workerStartError } from "./pdf-worker-start-error";

describe("workerStartError", () => {
  it("reports a worker that fails before any other has started", () => {
    const error = workerStartError(1, false);
    expect(error).not.toBeInstanceOf(PdfUserError);
    expect(error.message).toBe("PDF Worker 1 failed to start");
  });

  it("tells the user the device is short of memory once another worker has run", () => {
    const error = workerStartError(2, true);
    expect(error).toBeInstanceOf(PdfUserError);
    expect(error.message).toMatch(/short of memory/);
  });
});
