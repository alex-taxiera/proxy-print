import { describe, expect, it } from "vitest";

import { createFileHash } from "./create-file-hash";
import { readPickedFile } from "./read-picked-file";

describe("readPickedFile", () => {
  it("copies the file and hashes its contents", async () => {
    const picked = new File(["card art"], "card.png", {
      type: "image/png",
      lastModified: 1234,
    });

    const { file, hash } = await readPickedFile(picked);

    expect(file).not.toBe(picked);
    expect(file.name).toBe("card.png");
    expect(file.type).toBe("image/png");
    expect(file.lastModified).toBe(1234);
    expect(await file.text()).toBe("card art");
    expect(hash).toBe(await createFileHash(picked));
  });
});
