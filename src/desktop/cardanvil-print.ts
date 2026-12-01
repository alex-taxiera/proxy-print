import { invoke } from "@tauri-apps/api/core";

/**
 * Print jobs from Card Anvil (`src-tauri/src/cardanvil_print.rs`): cards it
 * forged, handed over to lay out and print. Card Anvil owns the protocol, in
 * `docs/print-jobs.md` in its repository. Desktop only.
 */

export type CardAnvilPrintImage = {
  /** Its file name in the request's folder. */
  file: string;
  mime: "image/png" | "image/jpeg";
  widthPx: number;
  heightPx: number;
  /** Bleed on each edge, in mm: `x` left and right, `y` top and bottom. */
  bleedMm: { x: number; y: number };
};

export type CardAnvilPrintItem = {
  /** Its position in Card Anvil's manifest. */
  index: number;
  front: CardAnvilPrintImage;
  back?: CardAnvilPrintImage;
  /** Copies to print, 1–100. */
  quantity: number;
  card?: { name: string; set?: string; collectorNumber?: string };
};

export type CardAnvilPrintRequest = {
  /** This app's id for it, 32 hex digits. */
  id: string;
  /** Milliseconds since the Unix epoch. */
  receivedAt: number;
  source: { app: string; version?: string; url?: string };
  title?: string;
  /** Every card's trimmed size, without bleed. */
  cardSize: { widthMm: number; heightMm: number };
  items: CardAnvilPrintItem[];
  /** Cards, or backs, whose images couldn't be taken, and why. */
  skipped: { index: number; face: "front" | "back"; reason: string }[];
};

/** Every request not yet answered, oldest first. */
export const pendingCardAnvilPrints = () =>
  invoke<CardAnvilPrintRequest[]>("cardanvil_print_pending");

/** Calls `onRequest` for each new request until the returned function is called. */
export const onCardAnvilPrint = async (
  onRequest: (request: CardAnvilPrintRequest) => void,
): Promise<() => void> => {
  const { listen } = await import("@tauri-apps/api/event");
  return listen<CardAnvilPrintRequest>("cardanvil-print://request", (event) =>
    onRequest(event.payload),
  );
};

/** One image's bytes. */
export const readCardAnvilPrintImage = (
  id: string,
  index: number,
  face: "front" | "back",
) => invoke<ArrayBuffer>("cardanvil_print_read_image", { id, index, face });

/** Forgets requests and deletes their images, once answered either way. */
export const resolveCardAnvilPrints = (ids: string[]) =>
  invoke<void>("cardanvil_print_resolve", { ids });
