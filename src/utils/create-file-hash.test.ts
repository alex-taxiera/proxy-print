import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createFileHash } from "./create-file-hash";

const file = new File([new TextEncoder().encode("card art")], "card.png");
const expected = createHash("sha256").update("card art").digest("hex");

describe("createFileHash", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hashes with Web Crypto", async () => {
    expect(await createFileHash(file)).toBe(expected);
  });

  it("gives the same hash without crypto.subtle (insecure context)", async () => {
    vi.stubGlobal("crypto", {});
    expect(await createFileHash(file)).toBe(expected);
  });
});
