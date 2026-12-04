import type { ErrorEvent } from "@sentry/react";

/**
 * @dnd-kit/dom 0.1.x captures the pointer from inside a timer when a drag
 * starts. If the pointer was released in the meantime (a quick tap, a touch
 * that scrolled), the browser throws NotFoundError and the drag just doesn't
 * start. Harmless, and newer @dnd-kit catches it, but upgrading changes drag
 * behaviour, so drop the report instead.
 */
export const isDndKitPointerCaptureError = (event: ErrorEvent) =>
  (event.exception?.values ?? []).some((exception) => {
    if (exception.type !== "NotFoundError") return false;
    const frames = exception.stacktrace?.frames ?? [];
    const fromDndKitStart = frames.some((frame) =>
      frame.function?.endsWith("handleStart"),
    );
    // Chrome names the method in the message; Safari only in a native frame.
    const isPointerCapture =
      exception.value?.includes("setPointerCapture") ||
      frames.some((frame) => frame.function === "setPointerCapture");
    return fromDndKitStart && isPointerCapture;
  });
