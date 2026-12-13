/**
 * Duplicate policy: what to do when the content hash of a download is already
 * known to the library.
 */

export type DedupePolicy = 'skip' | 'duplicate' | 'redownload';

export type DedupeAction =
  | { action: 'download' }
  | { action: 'skip'; reason: string }
  | { action: 'duplicate'; existing: string };

export type ExistsByMd5 = (md5: string) => Promise<string | null>;

export async function decideDedupe(
  md5: string | null,
  policy: DedupePolicy,
  existsByMd5: ExistsByMd5,
): Promise<DedupeAction> {
  if (policy === 'redownload' || md5 === null) return { action: 'download' };
  const existing = await existsByMd5(md5);
  if (existing === null) return { action: 'download' };
  if (policy === 'skip') return { action: 'skip', reason: `md5 ${md5} already stored at ${existing}` };
  return { action: 'duplicate', existing };
}
