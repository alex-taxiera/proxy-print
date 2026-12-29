import { sha256 } from "@/utils/sha256";

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

export const createFileHash = async (file: File): Promise<string> =>
  hashBytes(await file.arrayBuffer());

/** The same digest as `createFileHash`, of bytes already read. */
export const hashBytes = async (arrayBuffer: ArrayBuffer): Promise<string> => {
  // crypto.subtle only exists in secure contexts, so a page opened over plain
  // http has none. The fallback gives the same digest, so hashes stay stable.
  if (!globalThis.crypto?.subtle) {
    return toHex(sha256(new Uint8Array(arrayBuffer)));
  }
  const hashBuffer = await crypto.subtle.digest("SHA-256", arrayBuffer);
  return toHex(new Uint8Array(hashBuffer));
};
