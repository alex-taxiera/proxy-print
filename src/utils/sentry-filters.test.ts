import type { ErrorEvent } from "@sentry/react";
import { describe, expect, it } from "vitest";

import {
  isDndKitPointerCaptureError,
  isInjectedPageScriptError,
} from "./sentry-filters";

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

describe("isInjectedPageScriptError", () => {
  const page = "https://printmyproxy.com/";

  it("matches a stack that is only the page document", () => {
    expect(
      isInjectedPageScriptError(
        event([
          {
            type: "Error",
            value: "Na",
            stacktrace: {
              frames: [
                { filename: page, lineno: 520, colno: 409 },
                { filename: page, function: "zi", lineno: 202 },
              ],
            },
          },
        ]),
        `${page}#install`,
      ),
    ).toBe(true);
  });

  it("keeps a stack that runs through the app's bundle", () => {
    expect(
      isInjectedPageScriptError(
        event([
          {
            type: "Error",
            value: "Na",
            stacktrace: {
              frames: [
                { filename: page, lineno: 520 },
                { filename: `${page}assets/index-abc123.js`, lineno: 19 },
              ],
            },
          },
        ]),
        page,
      ),
    ).toBe(false);
  });

  it("keeps an error with no stack to judge by", () => {
    expect(
      isInjectedPageScriptError(event([{ type: "Error", value: "x" }]), page),
    ).toBe(false);
  });
});
