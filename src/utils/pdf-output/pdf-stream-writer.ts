/**
 * Writes one PDF a page at a time, for exports too large to build in memory.
 *
 * pdf-lib's `save()` builds the whole file as one array, which a browser
 * can't hold for a multi-gigabyte export. This writes each generated page's
 * objects out as soon as that page is added, so memory stays near the size
 * of one page, and keeps only their offsets for the cross-reference stream
 * at the end. It is the same merge the desktop app does natively
 * (`src-tauri/src/pdf_job.rs`): pages first, then the head's catalog entries
 * (the layout manifest attachment), then the page tree, catalog and xref.
 *
 * Objects are renumbered as they are written rather than copied with
 * pdf-lib's `PDFObjectCopier`, whose stream copies duplicate every image.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFObject,
  PDFPageLeaf,
  PDFRawStream,
  PDFRef,
  PDFStream,
  type PDFContext,
} from "pdf-lib";

/** Where the bytes go. Writes are awaited one at a time, in order. */
export type ByteSink = {
  write(bytes: Uint8Array<ArrayBuffer>): Promise<void>;
};

/** Small writes are gathered into chunks about this size. */
const CHUNK_BYTES = 4 * 1024 * 1024;

/** Catalog and page tree of the merged file; the rest are numbered after. */
const CATALOG_NUMBER = 1;
const PAGES_NUMBER = 2;

/** Byte offsets in the xref take five bytes: files up to a terabyte. */
const OFFSET_BYTES = 5;
const MAX_OFFSET = 2 ** (8 * OFFSET_BYTES);

const encoder = new TextEncoder();

/** Counts what has gone out, for the xref, and gathers small writes. */
class CountingWriter {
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

  async flush() {
    if (this.used === 0) return;
    const full = this.chunk.slice(0, this.used);
    this.used = 0;
    await this.sink.write(full);
  }
}

/** An object's bytes as pdf-lib would write them. */
const serialize = (object: PDFObject) => {
  const bytes = new Uint8Array(object.sizeInBytes());
  object.copyBytesInto(bytes, 0);
  return bytes;
};

/**
 * Renumbers the objects one source document's roots reach into the merged
 * file, and writes each one once.
 */
class Copier {
  private readonly ids = new Map<PDFRef, PDFRef>();
  private readonly queue: [old: PDFRef, next: PDFRef][] = [];
  private readonly pages: Set<PDFRef>;
  currentPage: PDFRef | null = null;

  constructor(
    private readonly writer: PdfStreamWriter,
    private readonly source: PDFContext,
    pages: PDFRef[] = [],
  ) {
    this.pages = new Set(pages);
  }

  assign(old: PDFRef) {
    let next = this.ids.get(old);
    if (!next) {
      next = this.writer.reserve();
      this.ids.set(old, next);
    }
    return next;
  }

  /**
   * Whether a reference may be followed: not to another page, nor to the
   * document's page tree or catalog, which would drag in everything.
   */
  private mayFollow(ref: PDFRef) {
    if (this.pages.has(ref)) return this.currentPage === ref;
    const target = this.source.lookup(ref);
    if (!(target instanceof PDFDict)) return true;
    const type = target.get(PDFName.Type);
    return !(
      type === PDFName.of("Page") ||
      type === PDFName.of("Pages") ||
      type === PDFName.of("Catalog")
    );
  }

  /**
   * `object` with every reference rewritten to its new number, queueing the
   * objects not seen yet. A reference that can't be followed becomes null.
   */
  map(object: PDFObject): PDFObject {
    if (object instanceof PDFRef) {
      const known = this.ids.get(object);
      if (known) return known;
      if (!this.mayFollow(object)) return PDFNull;
      const next = this.assign(object);
      this.queue.push([object, next]);
      return next;
    }
    if (object instanceof PDFArray) {
      const array = PDFArray.withContext(this.source);
      for (let i = 0; i < object.size(); i++)
        array.push(this.map(object.get(i)));
      return array;
    }
    if (object instanceof PDFRawStream) {
      return PDFRawStream.of(this.mapDict(object.dict), object.contents);
    }
    if (object instanceof PDFDict) return this.mapDict(object);
    return object;
  }

  private mapDict(dict: PDFDict) {
    const mapped = PDFDict.withContext(this.source);
    for (const [key, value] of dict.entries()) mapped.set(key, this.map(value));
    return mapped;
  }

  /** Writes everything queued, and whatever that reaches in turn. */
  async drain() {
    let entry: [PDFRef, PDFRef] | undefined;
    while ((entry = this.queue.shift())) {
      const [old, next] = entry;
      const object = this.source.lookup(old) ?? PDFNull;
      // Dropped from the source as it goes, so each image is held once.
      this.source.delete(old);
      await this.writer.writeObject(next, this.map(object));
    }
  }
}

/** A writer for one merged PDF. Add documents in order, then finish once. */
export class PdfStreamWriter {
  private readonly out: CountingWriter;
  /** Byte offset of each object, by number; 0 until it is written. */
  private readonly offsets: number[] = [0, 0, 0];
  private readonly kids: PDFRef[] = [];
  private started = false;

  constructor(sink: ByteSink) {
    this.out = new CountingWriter(sink);
  }

  /** Pages written so far. */
  get pageCount() {
    return this.kids.length;
  }

  reserve() {
    this.offsets.push(0);
    return PDFRef.of(this.offsets.length - 1);
  }

  private async start() {
    if (this.started) return;
    this.started = true;
    // The binary comment tells transfer tools the file isn't text.
    await this.out.write(
      new Uint8Array([
        ...encoder.encode("%PDF-1.7\n%"),
        0xe2,
        0xe3,
        0xcf,
        0xd3,
        0x0a,
      ]),
    );
  }

  async writeObject(ref: PDFRef, object: PDFObject) {
    await this.start();
    this.offsets[ref.objectNumber] = this.out.written;
    await this.out.writeText(`${ref.objectNumber} 0 obj\n`);
    if (object instanceof PDFRawStream) {
      // The dictionary, then the contents straight from the source bytes.
      object.dict.set(
        PDFName.of("Length"),
        PDFNumber.of(object.contents.length),
      );
      await this.out.write(serialize(object.dict));
      await this.out.writeText("\nstream\n");
      await this.out.write(object.contents as Uint8Array<ArrayBuffer>);
      await this.out.writeText("\nendstream");
    } else {
      if (object instanceof PDFStream) {
        throw new Error(`Can't write a ${object.constructor.name}`);
      }
      await this.out.write(serialize(object));
    }
    await this.out.writeText("\nendobj\n");
  }

  /** Appends every page of a PDF, in order. */
  async addDocument(bytes: Uint8Array) {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const pages = doc.getPages().map((page) => page.ref);
    const copier = new Copier(this, doc.context, pages);
    for (const page of doc.getPages()) {
      // What the page inherits from its page tree goes onto the page itself,
      // since its new parent has none of it.
      const leaf = page.node.clone();
      for (const name of PDFPageLeaf.InheritableEntries) {
        const key = PDFName.of(name);
        const value = leaf.getInheritableAttribute(key);
        if (!leaf.get(key) && value) leaf.set(key, value);
      }
      leaf.delete(PDFName.of("Parent"));

      const ref = copier.assign(page.ref);
      copier.currentPage = page.ref;
      const mapped = copier.map(leaf);
      if (!(mapped instanceof PDFDict))
        throw new Error("A page isn't a dictionary");
      mapped.set(PDFName.of("Parent"), PDFRef.of(PAGES_NUMBER));
      await this.writeObject(ref, mapped);
      await copier.drain();
      this.kids.push(ref);
    }
  }

  /**
   * Writes the head's catalog entries (all but its page tree) and document
   * information, then the page tree, catalog, xref and trailer.
   */
  async finish(head: Uint8Array) {
    const doc = await PDFDocument.load(head, { updateMetadata: false });
    const copier = new Copier(this, doc.context);
    const catalog = PDFDict.withContext(doc.context);
    for (const [key, value] of doc.catalog.entries()) {
      if (key === PDFName.of("Type") || key === PDFName.of("Pages")) continue;
      catalog.set(key, copier.map(value));
    }
    const infoRef = doc.context.trailerInfo.Info;
    const info = infoRef ? copier.map(infoRef) : undefined;
    await copier.drain();

    await this.writeObject(
      PDFRef.of(PAGES_NUMBER),
      doc.context.obj({
        Type: "Pages",
        Kids: this.kids,
        Count: this.kids.length,
      }),
    );
    catalog.set(PDFName.of("Type"), PDFName.of("Catalog"));
    catalog.set(PDFName.of("Pages"), PDFRef.of(PAGES_NUMBER));
    await this.writeObject(PDFRef.of(CATALOG_NUMBER), catalog);

    // A cross-reference stream rather than a table: a table's offsets stop
    // at ten digits, about 9.3 GB.
    const xref = this.reserve();
    const xrefOffset = this.out.written;
    this.offsets[xref.objectNumber] = xrefOffset;
    const width = 1 + OFFSET_BYTES + 2;
    const rows = new Uint8Array(this.offsets.length * width);
    // Object 0: the head of the free list.
    rows.set([0, 0, 0, 0, 0, 0, 0xff, 0xff]);
    for (let number = 1; number < this.offsets.length; number++) {
      const offset = this.offsets[number];
      if (offset === 0 || offset >= MAX_OFFSET) {
        throw new Error(`Object ${number} of the PDF was never written`);
      }
      const row = number * width;
      rows[row] = 1;
      for (let i = 0; i < OFFSET_BYTES; i++) {
        rows[row + OFFSET_BYTES - i] = Math.floor(offset / 256 ** i) % 256;
      }
    }
    const dict = doc.context.obj({
      Type: "XRef",
      Size: this.offsets.length,
      W: [1, OFFSET_BYTES, 2],
      Root: PDFRef.of(CATALOG_NUMBER),
    });
    if (info) dict.set(PDFName.of("Info"), info);
    await this.writeObject(xref, PDFRawStream.of(dict, rows));
    await this.out.writeText(`startxref\n${xrefOffset}\n%%EOF\n`);
    await this.out.flush();
  }
}
