import { Settings } from "@/context/SettingsContext";
import type { MarginChoice } from "@/queries/images";
import { blobSink, type ByteSink } from "@/utils/byte-sink";

import {
  BundleCardBack,
  BundleImageRef,
  BundleManifest,
  BundlePreset,
  BundleProject,
  DistributiveOmit,
  FORMAT_VERSION,
} from "./schema";
import { ZipWriter } from "./zip-writer";

export type BundleImageInput = {
  id: string;
  ref: DistributiveOmit<BundleImageRef, "path">;
  blob: Blob | null;
};

export type BundlePresetInput = {
  name: string;
  settings: Settings;
  basePdf: { name: string; pageCount: number; bytes: Uint8Array } | null;
  defaultCardBack:
    | { kind: "google"; id: string; name: string; query?: string }
    | {
        kind: "scryfall";
        uri: string;
        name: string;
        margin?: MarginChoice;
      }
    | {
        kind: "local";
        hash: string;
        fileName: string;
        mimeType: string;
        blob: Blob;
        margin?: MarginChoice;
      }
    | null;
};

export type BundleProjectInput = {
  name: string;
  slots: { front: string | null; back: string | null }[];
};

export type BuildBundleInput = {
  presets?: BundlePresetInput[];
  projects?: BundleProjectInput[];
  settings?: Settings | null;
  images: BundleImageInput[];
};

const extensionFromMimeType = (mimeType: string) => {
  const ext = mimeType.split("/").pop();
  return ext ? `.${ext}` : "";
};

/**
 * Writes a bundle to `sink` as it is built, reading each image as it goes,
 * so a project with gigabytes of images never sits in memory whole.
 */
export const writeBundle = async (input: BuildBundleInput, sink: ByteSink) => {
  const zip = new ZipWriter(sink);
  const images: Record<string, BundleImageRef> = {};

  for (const image of input.images) {
    if (image.blob) {
      const path = `images/${image.id}${extensionFromMimeType(image.ref.mimeType)}`;
      await zip.addFile(path, image.blob);
      images[image.id] = { ...image.ref, path };
    } else {
      images[image.id] = { ...image.ref };
    }
  }

  const presets: BundlePreset[] = [];
  for (const [index, preset] of (input.presets ?? []).entries()) {
    let basePdf: BundlePreset["basePdf"] = null;
    if (preset.basePdf) {
      const path = `presets/${index}/base.pdf`;
      await zip.addFile(path, preset.basePdf.bytes);
      basePdf = {
        name: preset.basePdf.name,
        pageCount: preset.basePdf.pageCount,
        path,
      };
    }

    let defaultCardBack: BundleCardBack | null = null;
    if (preset.defaultCardBack) {
      if (preset.defaultCardBack.kind === "local") {
        const cardBack = preset.defaultCardBack;
        const path = `presets/${index}/card-back${extensionFromMimeType(cardBack.mimeType)}`;
        await zip.addFile(path, cardBack.blob);
        defaultCardBack = {
          kind: "local",
          hash: cardBack.hash,
          fileName: cardBack.fileName,
          mimeType: cardBack.mimeType,
          path,
          margin: cardBack.margin,
        };
      } else {
        defaultCardBack = preset.defaultCardBack;
      }
    }

    presets.push({
      name: preset.name,
      settings: preset.settings,
      basePdf,
      defaultCardBack,
    });
  }

  const projects: BundleProject[] = (input.projects ?? []).map((project) => ({
    name: project.name,
    slots: project.slots,
  }));

  const manifest: BundleManifest = {
    format: "proxy-print/bundle",
    formatVersion: FORMAT_VERSION,
    ...(input.presets ? { presets } : {}),
    ...(input.projects ? { projects } : {}),
    settings: input.settings ?? null,
    images,
  };

  await zip.addFile("manifest.json", JSON.stringify(manifest));
  await zip.finish();
};

export const BUNDLE_MIME_TYPE = "application/zip";

/** The whole bundle as a Blob, where it is small enough to hold. */
export const buildBundle = async (input: BuildBundleInput): Promise<Blob> => {
  const { sink, toBlob } = blobSink();
  await writeBundle(input, sink);
  return toBlob(BUNDLE_MIME_TYPE);
};

/**
 * Roughly how many bytes `writeBundle` will write: the files it carries,
 * without the few bytes of zip headers and manifest around them. Enough to
 * show progress against.
 */
export const bundleContentSize = (input: BuildBundleInput) => {
  let size = 0;
  for (const image of input.images) size += image.blob?.size ?? 0;
  for (const preset of input.presets ?? []) {
    size += preset.basePdf?.bytes.byteLength ?? 0;
    if (preset.defaultCardBack?.kind === "local") {
      size += preset.defaultCardBack.blob.size;
    }
  }
  return size;
};
