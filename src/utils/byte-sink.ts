/**
 * Where a file's bytes go as it is written, for exports too large to build
 * in memory first: a file on disk (`FileTarget`, or the desktop app's
 * `openDesktopFile`), or a Blob gathered for a download.
 */

/** Takes a file's bytes in order. Writes are awaited one at a time. */
export type ByteSink = {
  write(bytes: Uint8Array<ArrayBuffer>): Promise<void>;
};

/** Small writes are gathered into chunks about this size. */
const CHUNK_BYTES = 4 * 1024 * 1024;

const encoder = new TextEncoder();

/**
 * Gathers small writes into chunks of a few megabytes before passing them on,
 * so a sink that crosses to another process isn't called once per header,
 * and counts what has gone out, for formats that record offsets.
 */
export class ChunkedWriter {
  written = 0;
  private chunk = new Uint8Array(CHUNK_BYTES);
  private used = 0;

  constructor(private readonly sink: ByteSink) {}

  async write(bytes: Uint8Array<ArrayBuffer>) {
    this.written += bytes.length;
    if (bytes.length >= CHUNK_BYTES) {
      // An image's bytes: send them as they are, without a copy.
      await this.flush();
      await this.sink.write(bytes);
      return;
    }
    if (this.used + bytes.length > CHUNK_BYTES) await this.flush();
    this.chunk.set(bytes, this.used);
    this.used += bytes.length;
  }

  writeText(text: string) {
    return this.write(encoder.encode(text));
  }

  /** Passes on what is gathered. Call it once the last write is in. */
  async flush() {
    if (this.used === 0) return;
    const full = this.chunk.slice(0, this.used);
    this.used = 0;
    await this.sink.write(full);
  }
}

/** Writes a Blob's bytes to `out` as they are read, without holding them. */
export const writeBlob = async (
  out: ByteSink,
  blob: Blob,
  onChunk?: (bytes: Uint8Array<ArrayBuffer>) => void,
) => {
  const reader = blob.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    // A stream's chunks are their own copies, safe to keep and send on.
    onChunk?.(value);
    await out.write(value);
  }
};

/** A sink that gathers everything into a Blob, for a browser download. */
export const blobSink = () => {
  const parts: BlobPart[] = [];
  return {
    sink: {
      write: (bytes: Uint8Array<ArrayBuffer>) => {
        parts.push(bytes);
        return Promise.resolve();
      },
    } satisfies ByteSink,
    toBlob: (type: string) => new Blob(parts, { type }),
  };
};
