import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { blobSink } from "@/utils/byte-sink";

import { crc32, ZipWriter } from "./zip-writer";

const files: [string, Blob | Uint8Array | string][] = [
  ["manifest.json", JSON.stringify({ hello: "world" })],
  ["images/a.png", new Uint8Array([137, 80, 78, 71, 0, 1, 2, 3])],
  // Larger than a stream chunk, so its CRC is carried across reads.
  [
    "images/b.bin",
    new Blob([new Uint8Array(3 * 1024 * 1024).map((_, i) => i % 251)]),
  ],
  ["presets/0/Größe ✓.txt", "unicode name"],
  ["empty.txt", ""],
];

const writeZip = async (options?: { forceZip64?: boolean }) => {
  const { sink, toBlob } = blobSink();
  const zip = new ZipWriter(sink, options);
  for (const [path, data] of files) await zip.addFile(path, data);
  await zip.finish();
  return toBlob("application/zip");
};

const bytesOf = async (data: Blob | Uint8Array | string) =>
  new Uint8Array(await new Blob([data as BlobPart]).arrayBuffer());

describe("ZipWriter", () => {
  it.each([
    ["plain", false],
    ["Zip64", true],
  ])("writes a %s zip JSZip reads back", async (_, forceZip64) => {
    const zip = await JSZip.loadAsync(
      await (await writeZip({ forceZip64 })).arrayBuffer(),
      { checkCRC32: true },
    );

    expect(Object.keys(zip.files)).toEqual(files.map(([path]) => path));
    for (const [path, data] of files) {
      const read = await zip.file(path)!.async("uint8array");
      // Buffer.equals: toEqual walks a large array element by element.
      expect(Buffer.from(read).equals(await bytesOf(data))).toBe(true);
    }
  });

  it("computes the standard CRC-32", () => {
    expect(crc32(0, new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    const bytes = new TextEncoder().encode("123456789");
    expect(crc32(crc32(0, bytes.subarray(0, 4)), bytes.subarray(4))).toBe(
      0xcbf43926,
    );
  });

  it("hands the sink chunks, not one write per header", async () => {
    const writes: number[] = [];
    const zip = new ZipWriter({
      write: (bytes) => {
        writes.push(bytes.length);
        return Promise.resolve();
      },
    });
    for (let i = 0; i < 100; i++) await zip.addFile(`f${i}.txt`, "x");
    await zip.finish();

    expect(writes).toHaveLength(1);
  });
});
