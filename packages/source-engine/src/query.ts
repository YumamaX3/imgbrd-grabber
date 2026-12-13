/**
 * Executes one search against one loaded source model:
 * model builds a request description → host validates and performs it →
 * model parses the body → results are normalized into the platform's image model.
 *
 * The model never touches the network; every URL it names is validated here.
 */
import { AppError, type SsrfPolicy } from '@grabber/shared';
import type { NormalizedImage, TagWithType } from '@grabber/domain';
import { httpRequest, type CookieJar, type HttpResult } from './http-client.js';

export interface SourceRuntime {
  sourceId: string;
  source: ISource;
  /** Which api key of the model to use (e.g. "json"); defaults to the first. */
  apiId?: string;
  baseUrl: string;
  jar?: CookieJar;
  policy: SsrfPolicy;
  proxyUrl?: string | null;
  userAgent?: string;
  timeoutMs?: number;
  loggedIn?: boolean;
  headers?: Record<string, string>;
}

export interface SearchPage {
  images: NormalizedImage[];
  pageCount?: number;
  imageCount?: number;
  urlNextPage?: string;
  urlPrevPage?: string;
}

function pickApi(rt: SourceRuntime): { id: string; api: IApi } {
  const entries = Object.entries(rt.source.apis);
  const first = entries[0];
  if (!first) throw new AppError('UNSUPPORTED', `Source ${rt.source.name} declares no APIs`);
  if (!rt.apiId) return { id: first[0], api: first[1] };
  const found = entries.find(([id]) => id === rt.apiId);
  if (!found) throw new AppError('UNSUPPORTED', `Source ${rt.source.name} has no API "${rt.apiId}"`);
  return { id: found[0], api: found[1] };
}

function isErrorResponse(req: IRequest | IError): req is IError {
  return typeof (req as IError).error === 'string';
}

async function perform(rt: SourceRuntime, req: IRequest | IError | string): Promise<HttpResult> {
  if (typeof req === 'string') {
    return httpRequest(absolutize(rt.baseUrl, req), { ...rt, headers: rt.headers });
  }
  if (isErrorResponse(req)) throw new AppError('UPSTREAM', req.error);
  const headers = { ...rt.headers, ...req.headers };
  if (req.method === 'POST') {
    let body: string;
    const contentTypeGiven = Object.keys(headers).some((h) => h.toLowerCase() === 'content-type');
    if (typeof req.data === 'string') {
      body = req.data;
    } else {
      body = JSON.stringify(req.data ?? {});
      if (!contentTypeGiven) headers['content-type'] = 'application/json';
    }
    return httpRequest(absolutize(rt.baseUrl, req.url), { ...rt, headers, method: 'POST', body });
  }
  return httpRequest(absolutize(rt.baseUrl, req.url), { ...rt, headers });
}

export function absolutize(baseUrl: string, url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return new URL(url.replace(/^\//, ''), base).toString();
}

function tagListToTyped(flatTags: (ITag | string)[], tagsByType: Record<string, string[]>): TagWithType[] {
  const out: TagWithType[] = [];
  const seen: Record<string, true> = {};
  for (const t of flatTags) {
    const item: TagWithType =
      typeof t === 'string'
        ? (([type, name]) => ({ name, type }))(splitTag(t))
        : { name: t.name, type: t.type ?? 'general', count: t.count, id: t.id };
    seen[`${item.type}:${item.name}`] = true;
    out.push(item);
  }
  for (const [type, list] of Object.entries(tagsByType)) {
    for (const name of list) {
      if (!seen[`${type}:${name}`]) out.push({ name, type });
    }
  }
  return out;
}

export function normalizeImage(rt: SourceRuntime, img: IImage): NormalizedImage {
  const tagsByType: Record<string, string[]> = {};
  // A model's return value is untrusted at runtime even when the contract promises an array.
  const rawTags: unknown = img.tags;
  const flatTags: (ITag | string)[] =
    typeof rawTags === 'string' ? rawTags.split(/\s+/).filter(Boolean) : Array.isArray(rawTags) ? rawTags : [];
  for (const t of flatTags) {
    const [type, name] = typeof t === 'string' ? splitTag(t) : [t.type ?? 'general', t.name];
    (tagsByType[type] ??= []).push(name);
  }
  for (const key of Object.keys(img)) {
    if (!key.startsWith('tags_')) continue;
    const val: unknown = (img as Record<string, unknown>)[key];
    if (typeof val === 'string' && val.length > 0) tagsByType[key.slice(5)] = val.split(' ');
  }

  const fullMedia = img.medias?.find((m) => (m.type ?? 'full') === 'full' && m.url);
  const sampleMedia = img.medias?.find((m) => m.type === 'sample');
  const previewMedia = img.medias?.find((m) => m.type === 'preview');
  const fileUrl = fullMedia?.url ?? img.file_url;
  const extFromUrl = fileUrl ? /\.([a-z0-9]+)(?:[?#]|$)/i.exec(fileUrl)?.[1]?.toLowerCase() : undefined;

  return {
    key: `${rt.sourceId}:${img.id ?? img.md5 ?? 'unknown'}`,
    sourceId: rt.sourceId,
    sourceName: rt.source.name,
    id: img.id,
    md5: img.md5,
    pageUrl: img.page_url,
    fileUrl,
    sampleUrl: sampleMedia?.url ?? img.sample_url,
    previewUrl: previewMedia?.url ?? img.preview_url,
    ext: img.ext ?? extFromUrl,
    width: img.width ?? fullMedia?.width,
    height: img.height ?? fullMedia?.height,
    fileSize: img.file_size ?? fullMedia?.file_size,
    rating: img.rating,
    score: img.score,
    author: img.author,
    createdAt: img.created_at ?? img.date,
    tags: tagListToTyped(flatTags, tagsByType),
    tagsByType,
    medias: img.medias?.map((m) => ({
      url: m.url,
      type: m.type ?? 'full',
      width: m.width,
      height: m.height,
      fileSize: m.file_size,
      bitrate: m.bitrate,
      rect: m.rect,
    })),
    tokens: img.tokens ?? {},
    raw: img as Record<string, unknown>,
  };
}

function splitTag(tag: string): [string, string] {
  const sep = tag.indexOf(':');
  if (sep > 0) return [tag.slice(0, sep), tag.slice(sep + 1)];
  return ['general', tag];
}

export interface SearchInput {
  query: string;
  page: number;
  limit: number;
  previous?: IPreviousSearch;
  meta?: Record<string, unknown>;
  order?: string;
}

export async function searchSource(rt: SourceRuntime, input: SearchInput): Promise<SearchPage> {
  const { api } = pickApi(rt);
  const query: ISearchQuery = { search: input.query, page: input.page };
  const opts: IUrlOptions = {
    limit: Math.min(input.limit, api.maxLimit ?? input.limit),
    baseUrl: rt.baseUrl,
    loggedIn: rt.loggedIn ?? false,
    page: input.page,
  };
  const request = api.search.url(query, opts, input.previous);
  const res = await perform(rt, request);
  const parsed = api.search.parse(res.body, res.status);
  if ('error' in parsed && parsed.error) {
    if (!api.search.parseErrors || res.status >= 400) throw new AppError('UPSTREAM', `${rt.source.name}: ${parsed.error}`);
  }
  const page = parsed as IParsedSearch;
  const images = (page.images ?? []).map((img) => normalizeImage(rt, img));
  return {
    images,
    pageCount: page.pageCount,
    imageCount: page.imageCount,
    urlNextPage: page.urlNextPage,
    urlPrevPage: page.urlPrevPage,
  };
}
