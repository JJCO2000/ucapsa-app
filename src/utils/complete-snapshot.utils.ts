// Collect a complete, ordered server snapshot before touching local persistence.
// Unlike a short-page heuristic, exact count also handles a lower server row cap.
// This detects count drift and duplicate rows, not a transactional server snapshot.
const PAGE_SIZE = 200;

export function incompleteSnapshotError(message: string) {
  return Object.assign(new Error(message), { code: 'UCAPSA_INCOMPLETE_SNAPSHOT' });
}

type Page<T> = { data: T[] | null; count: number | null; error: unknown };

export async function readCompleteSnapshot<T extends { id: string }>(
  fetchPage: (from: number, to: number) => PromiseLike<Page<T>>,
  signal?: AbortSignal,
): Promise<T[]> {
  const rows: T[] = [];
  const ids = new Set<string>();
  let expected: number | undefined;
  do {
    if (signal?.aborted) throw new Error('Snapshot read cancelled.');
    const result = await fetchPage(rows.length, rows.length + PAGE_SIZE - 1);
    if (signal?.aborted) throw new Error('Snapshot read cancelled.');
    if (result.error) throw result.error;
    if (!Array.isArray(result.data) || result.count === null || !Number.isSafeInteger(result.count) || result.count < 0 ||
        (expected !== undefined && result.count !== expected)) {
      throw incompleteSnapshotError('Incomplete or changing server snapshot.');
    }
    expected = result.count;
    for (const row of result.data) {
      if (!row?.id || ids.has(row.id)) throw incompleteSnapshotError('Duplicate or missing server snapshot ID.');
      ids.add(row.id);
      rows.push(row);
    }
    if (rows.length > expected || (rows.length < expected && result.data.length === 0)) {
      throw incompleteSnapshotError('Incomplete server snapshot.');
    }
  } while (rows.length < expected);
  return rows;
}

