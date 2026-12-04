import type { ErrorEvent } from "@sentry/react";
import { describe, expect, it } from "vitest";

import { isDndKitPointerCaptureError } from "./sentry-filters";

const event = (exception: NonNullable<ErrorEvent["exception"]>["values"]) =>
  ({ type: undefined, exception: { values: exception } }) as ErrorEvent;

describe("isDndKitPointerCaptureError", () => {
  it("matches Chrome's report", () => {
    expect(
      isDndKitPointerCaptureError(
        event([
          {
            type: "NotFoundError",
            value:
              "Failed to execute 'setPointerCapture' on 'Element': No active pointer with the given id is found.",
            stacktrace: { frames: [{ function: "Il.handleStart" }] },
          },
        ]),
      ),
    ).toBe(true);
  });

  it("matches Safari's report, which names the method only in a frame", () => {
    expect(
      isDndKitPointerCaptureError(
        event([
          {
            type: "NotFoundError",
            value: "The object can not be found here.",
            stacktrace: {
              frames: [
                { function: "Il.handleStart" },
                { function: "setPointerCapture" },
              ],
            },
          },
        ]),
      ),
    ).toBe(true);
  });

  it("keeps other NotFoundErrors", () => {
    expect(
      isDndKitPointerCaptureError(
        event([
          {
            type: "NotFoundError",
            value:
              "Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node.",
            stacktrace: { frames: [{ function: "commitDeletion" }] },
          },
        ]),
      ),
    ).toBe(false);
  });
});
