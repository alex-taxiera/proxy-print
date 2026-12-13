import { describe, expect, it } from "vitest";

import { PdfUserError } from "@/utils/pdf-user-error";

import { workerStartError } from "./pdf-worker-start-error";

describe("workerStartError", () => {
  it("reports a worker that fails before any other has started", () => {
    const error = workerStartError(1, {
      anotherWorkerStarted: false,
      offline: false,
    });
    expect(error).not.toBeInstanceOf(PdfUserError);
    expect(error.message).toBe("PDF Worker 1 failed to start");
  });

  it("tells the user what to check once another worker has run", () => {
    const error = workerStartError(2, {
      anotherWorkerStarted: true,
      offline: false,
    });
    expect(error).toBeInstanceOf(PdfUserError);
    expect(error.message).toMatch(/connection dropped/);
  });

  it("tells the user to check their connection when the site can't be reached", () => {
    const error = workerStartError(1, {
      anotherWorkerStarted: false,
      offline: true,
    });
    expect(error).toBeInstanceOf(PdfUserError);
    expect(error.message).toMatch(/internet connection dropped/);
  });
});
