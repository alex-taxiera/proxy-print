import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";

import { sha256 } from "./sha256";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const nodeSha256 = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

describe("sha256", () => {
  it("matches the standard test vectors", () => {
    expect(hex(sha256(new Uint8Array()))).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(hex(sha256(new TextEncoder().encode("abc")))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  // Lengths around the 55/56/64-byte padding boundaries, plus larger inputs.
  it.each([1, 55, 56, 63, 64, 65, 119, 120, 128, 1000, 100_003])(
    "matches node's digest for %i bytes",
    (length) => {
      const bytes = new Uint8Array(randomBytes(length));
      expect(hex(sha256(bytes))).toBe(nodeSha256(bytes));
    },
  );
});
