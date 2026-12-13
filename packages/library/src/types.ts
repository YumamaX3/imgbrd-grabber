export type HashAlgorithm = 'md5' | 'sha256' | 'phash';

export interface LibraryFile {
  path: string;
  size: number;
  mtime: number;
  ext: string;
  md5?: string | undefined;
  sha256?: string | undefined;
  width?: number | undefined;
  height?: number | undefined;
  sourceId?: string | undefined;
  imageKey?: string | undefined;
  tags?: string[] | undefined;
  phash?: string | undefined;
  deletedAt?: number | null | undefined;
}

export interface DuplicateGroup {
  md5: string;
  files: LibraryFile[];
  size: number;
  count: number;
  wastedBytes: number;
}

export interface ScanOptions {
  roots: string[];
  extensions?: string[];
  hashAlgorithms?: Set<HashAlgorithm>;
  followSymlinks?: boolean;
  maxFileBytes?: number | null | undefined;
  batchSize?: number;
  includeHidden?: boolean;
  pruneDirs?: string[];
  sourceId?: string | undefined;
  markMissingDeleted?: boolean;
  detectBroken?: boolean;
}

export interface BrokenFile {
  path: string;
  ext: string;
  error: string;
}

export interface ScanBatch {
  files: LibraryFile[];
  broken: BrokenFile[];
}

export interface ScanSummary {
  scanned: number;
  indexed: number;
  unchanged: number;
  broken: BrokenFile[];
  markedDeleted: number;
  batches: number;
}

export type DuplicatePolicy = 'skip' | 'redownload' | 'copy' | 'move' | 'symlink' | 'hardlink';

export type ExistingTarget = 'none' | 'identical' | 'different';

export interface DuplicateDecision {
  policy: DuplicatePolicy;
  existing: ExistingTarget;
}

export interface ResolvedTarget {
  path: string;
  existing: ExistingTarget;
}

export type DuplicateAction =
  | 'skipped-equal'
  | 'skipped-existing'
  | 'removed'
  | 'moved'
  | 'copied'
  | 'symlinked'
  | 'hardlinked'
  | 'copied-fallback'
  | 'kept-inflowing';

export interface DuplicateResult {
  action: DuplicateAction;
  target: string;
  source?: string | undefined;
  policy: DuplicatePolicy;
  detail?: string | undefined;
}
