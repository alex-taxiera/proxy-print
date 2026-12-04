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

const withoutQueryOrHash = (url: string) => url.split(/[?#]/)[0];

/**
 * The app ships no inline scripts (index.html only loads the bundle), so a
 * stack whose every frame is the page document itself comes from code the
 * browser injected, such as Chrome for iOS's own page scripts.
 */
export const isInjectedPageScriptError = (
  event: ErrorEvent,
  pageUrl: string,
) => {
  const page = withoutQueryOrHash(pageUrl);
  const frames = (event.exception?.values ?? []).flatMap(
    (exception) => exception.stacktrace?.frames ?? [],
  );
  return (
    frames.length > 0 &&
    frames.every(
      (frame) =>
        frame.filename !== undefined &&
        withoutQueryOrHash(frame.filename) === page,
    )
  );
};
