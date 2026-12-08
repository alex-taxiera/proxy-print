const SIZE = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

/** A byte count in the largest unit that keeps it at or above 1. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${SIZE.format(bytes / 1024)} KB`;
  if (bytes < 1024 ** 3) return `${SIZE.format(bytes / 1024 ** 2)} MB`;
  return `${SIZE.format(bytes / 1024 ** 3)} GB`;
}
