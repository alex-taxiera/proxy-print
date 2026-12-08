/**
 * Writes a zip one file at a time, for bundles too large to build in memory.
 *
 * JSZip's `generateAsync` builds the whole archive as one array, on top of
 * the copy of every file it was given: a project with gigabytes of images
 * needs several times that in memory, which a webview can't hold. This writes
 * each file's bytes out as they are read, and keeps only the few dozen bytes
 * of its central directory entry for the end.
 *
 * Files are stored, not compressed (images and PDFs barely compress), with
 * their CRC in a data descriptor after the data so nothing has to be read
 * twice. Zip64 records are added where a size or an offset passes 4 GiB, or
 * there are more than 65,535 files; JSZip reads them.
 */
import { ChunkedWriter, writeBlob, type ByteSink } from "@/utils/byte-sink";

const LOCAL_HEADER = 0x04034b50;
const DATA_DESCRIPTOR = 0x08074b50;
const CENTRAL_HEADER = 0x02014b50;
const ZIP64_END = 0x06064b50;
const ZIP64_LOCATOR = 0x07064b50;
const END = 0x06054b50;

/** Sizes follow the data (bit 3); names are UTF-8 (bit 11). */
const FLAGS = 0x0008 | 0x0800;
const VERSION = 20;
const VERSION_ZIP64 = 45;
const ZIP64_EXTRA = 0x0001;

/** The largest value a 32-bit field holds; it also means "see Zip64". */
const MAX_32 = 0xffffffff;
const MAX_16 = 0xffff;

const crcTable = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

/** Continues a CRC-32 over `bytes`. Start from 0. */
export const crc32 = (crc: number, bytes: Uint8Array) => {
  let c = ~crc;
  for (let i = 0; i < bytes.length; i++) {
    c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return ~c >>> 0;
};

/** Little-endian fields, written in order. */
class Fields {
  readonly bytes: Uint8Array<ArrayBuffer>;
  private view: DataView;
  private at = 0;

  constructor(length: number) {
    this.bytes = new Uint8Array(length);
    this.view = new DataView(this.bytes.buffer);
  }

  u16(value: number) {
    this.view.setUint16(this.at, value, true);
    this.at += 2;
    return this;
  }

  u32(value: number) {
    this.view.setUint32(this.at, value, true);
    this.at += 4;
    return this;
  }

  u64(value: number) {
    this.u32(value % 2 ** 32);
    return this.u32(Math.floor(value / 2 ** 32));
  }

  raw(bytes: Uint8Array) {
    this.bytes.set(bytes, this.at);
    this.at += bytes.length;
    return this;
  }
}

/** MS-DOS date and time fields, in local time as zip tools expect. */
const dosDateTime = (date: Date) => ({
  time:
    (date.getHours() << 11) |
    (date.getMinutes() << 5) |
    Math.floor(date.getSeconds() / 2),
  date:
    ((Math.max(date.getFullYear(), 1980) - 1980) << 9) |
    ((date.getMonth() + 1) << 5) |
    date.getDate(),
});

type Entry = {
  name: Uint8Array;
  offset: number;
  size: number;
  crc: number;
  zip64: boolean;
};

const encoder = new TextEncoder();

export class ZipWriter {
  private readonly out: ChunkedWriter;
  private readonly entries: Entry[] = [];
  private readonly stamp = dosDateTime(new Date());

  /**
   * `forceZip64` writes Zip64 records for every file and the end, as a
   * multi-gigabyte archive would have: for tests.
   */
  constructor(
    sink: ByteSink,
    private readonly options: { forceZip64?: boolean } = {},
  ) {
    this.out = new ChunkedWriter(sink);
  }

  /** Adds a file, reading a Blob's bytes as they are written. */
  async addFile(path: string, data: Blob | Uint8Array | string) {
    const blob =
      data instanceof Blob
        ? data
        : new Blob([typeof data === "string" ? data : new Uint8Array(data)]);
    const name = encoder.encode(path);
    const offset = this.out.written;
    const zip64 = this.options.forceZip64 === true || blob.size >= MAX_32;

    // The CRC and sizes go in the data descriptor; Zip64 has the sizes'
    // place kept in its extra field, as the format asks.
    const header = new Fields(30 + name.length + (zip64 ? 20 : 0))
      .u32(LOCAL_HEADER)
      .u16(zip64 ? VERSION_ZIP64 : VERSION)
      .u16(FLAGS)
      .u16(0)
      .u16(this.stamp.time)
      .u16(this.stamp.date)
      .u32(0)
      .u32(zip64 ? MAX_32 : 0)
      .u32(zip64 ? MAX_32 : 0)
      .u16(name.length)
      .u16(zip64 ? 20 : 0)
      .raw(name);
    if (zip64) header.u16(ZIP64_EXTRA).u16(16).u64(0).u64(0);
    await this.out.write(header.bytes);

    let crc = 0;
    let size = 0;
    await writeBlob(this.out, blob, (bytes) => {
      crc = crc32(crc, bytes);
      size += bytes.length;
    });

    const descriptor = new Fields(zip64 ? 24 : 16)
      .u32(DATA_DESCRIPTOR)
      .u32(crc);
    if (zip64) descriptor.u64(size).u64(size);
    else descriptor.u32(size).u32(size);
    await this.out.write(descriptor.bytes);

    this.entries.push({ name, offset, size, crc, zip64 });
  }

  /** Writes the central directory and the end records. */
  async finish() {
    const force = this.options.forceZip64 === true;
    const directoryOffset = this.out.written;

    for (const entry of this.entries) {
      const bigSize = entry.zip64;
      const bigOffset = force || entry.offset >= MAX_32;
      const extra = (bigSize ? 16 : 0) + (bigOffset ? 8 : 0);
      const header = new Fields(
        46 + entry.name.length + (extra ? 4 + extra : 0),
      )
        .u32(CENTRAL_HEADER)
        .u16(VERSION_ZIP64)
        .u16(bigSize || bigOffset ? VERSION_ZIP64 : VERSION)
        .u16(FLAGS)
        .u16(0)
        .u16(this.stamp.time)
        .u16(this.stamp.date)
        .u32(entry.crc)
        .u32(bigSize ? MAX_32 : entry.size)
        .u32(bigSize ? MAX_32 : entry.size)
        .u16(entry.name.length)
        .u16(extra ? 4 + extra : 0)
        .u16(0)
        .u16(0)
        .u16(0)
        .u32(0)
        .u32(bigOffset ? MAX_32 : entry.offset)
        .raw(entry.name);
      if (extra) {
        header.u16(ZIP64_EXTRA).u16(extra);
        if (bigSize) header.u64(entry.size).u64(entry.size);
        if (bigOffset) header.u64(entry.offset);
      }
      await this.out.write(header.bytes);
    }

    const directorySize = this.out.written - directoryOffset;
    const count = this.entries.length;
    const zip64End =
      force ||
      count >= MAX_16 ||
      directoryOffset >= MAX_32 ||
      directorySize >= MAX_32;

    if (zip64End) {
      const recordOffset = this.out.written;
      await this.out.write(
        new Fields(56 + 20)
          .u32(ZIP64_END)
          .u64(44)
          .u16(VERSION_ZIP64)
          .u16(VERSION_ZIP64)
          .u32(0)
          .u32(0)
          .u64(count)
          .u64(count)
          .u64(directorySize)
          .u64(directoryOffset)
          .u32(ZIP64_LOCATOR)
          .u32(0)
          .u64(recordOffset)
          .u32(1).bytes,
      );
    }

    await this.out.write(
      new Fields(22)
        .u32(END)
        .u16(0)
        .u16(0)
        .u16(zip64End ? MAX_16 : count)
        .u16(zip64End ? MAX_16 : count)
        .u32(zip64End ? MAX_32 : directorySize)
        .u32(zip64End ? MAX_32 : directoryOffset)
        .u16(0).bytes,
    );
    await this.out.flush();
  }
}
