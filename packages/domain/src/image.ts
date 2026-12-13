/**
 * Normalized image record shared by the source engine, search, downloads and library.
 * Mirrors the upstream IImage contract (src/sites/types.d.ts) plus web-platform fields.
 */

export interface ImageMedia {
  url: string;
  type: 'full' | 'sample' | 'preview';
  width?: number;
  height?: number;
  fileSize?: number;
  bitrate?: number;
  rect?: { x: number; y: number; width: number; height: number };
}

export interface TagWithType {
  name: string;
  type?: string;
  count?: number;
  id?: number;
}

export interface NormalizedImage {
  /** Stable key: `<sourceId>:<id>` or `<sourceId>:<md5>`. */
  key: string;
  sourceId: string;
  sourceName: string;
  id?: number | string;
  md5?: string;
  /** Image page URL (the HTML page showing it). */
  pageUrl?: string;
  /** Direct file URL chosen for download (full preferred). */
  fileUrl?: string;
  sampleUrl?: string;
  previewUrl?: string;
  ext?: string;
  width?: number;
  height?: number;
  fileSize?: number;
  rating?: string;
  score?: number;
  author?: string;
  createdAt?: string;
  tags: TagWithType[];
  /** Raw tag strings grouped by namespace, as the source returned them. */
  tagsByType: Record<string, string[]>;
  medias?: ImageMedia[];
  /** Extra source-specific tokens for the filename engine. */
  tokens: Record<string, unknown>;
  /** Anything the source returned we did not normalize (kept for the details view). */
  raw?: Record<string, unknown>;
}

export function imageRatingClass(rating: string | undefined): 'safe' | 'questionable' | 'explicit' | 'unknown' {
  if (!rating) return 'unknown';
  const r = rating.toLowerCase();
  if (r === 's' || r === 'safe' || r === 'g' || r === 'general') return 'safe';
  if (r === 'q' || r === 'questionable' || r === 'sensitive') return 'questionable';
  if (r === 'e' || r === 'explicit' || r === 'adult') return 'explicit';
  return 'unknown';
}
