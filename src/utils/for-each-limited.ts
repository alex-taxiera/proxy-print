/**
 * Runs `task` for every item, at most `limit` at a time: enough to keep busy
 * without holding every card's canvases in memory at once.
 */
export const forEachLimited = async <T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> => {
  const queue = [...items];
  const worker = async () => {
    while (queue.length > 0) await task(queue.shift()!);
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, queue.length) }, worker),
  );
};
