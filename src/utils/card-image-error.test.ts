import { describe, expect, it } from "vitest";

import { cardImageError } from "./card-image-error";
import { PdfUserError } from "./pdf-user-error";

const lostBlob = () => {
  const lost = new Blob(["abc"]);
  lost.slice = () =>
    ({
      arrayBuffer: () =>
        Promise.reject(new DOMException("gone", "NotReadableError")),
    }) as unknown as Blob;
  return lost;
};

describe("cardImageError", () => {
  it("names the card and keeps the cause when its image won't decode", async () => {
    const cause = new Error("Failed to load image from file");
    const error = await cardImageError("bolt.png", new Blob(["abc"]), cause);

    expect(error).not.toBeInstanceOf(PdfUserError);
    expect(error.message).toBe(
      'Couldn\'t read the image for "bolt.png". Try removing and re-adding that card.',
    );
    expect(error.cause).toBe(cause);
  });

  it("is the user's to fix when the browser lost the image's file", async () => {
    const cause = new Error("Failed to load image from file");
    const error = await cardImageError("bolt.png", lostBlob(), cause);

    expect(error).toBeInstanceOf(PdfUserError);
    expect(error.message).toContain('"bolt.png"');
    expect(error.cause).toBe(cause);
  });
});
