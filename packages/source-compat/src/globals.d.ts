/**
 * The sandbox globals a Grabber site model may rely on.
 * This file mirrors src/sites/helper.ts + src/sites/types.d.ts from upstream.
 * ISource, IApi, IImage, ITag, ... are ambient (declared in types.d.ts).
 */

interface IPreviousSearch {
  page: number;
  minId: string;
  maxId: string;
  minIdM1: string;
  maxIdP1: string;
  minDate?: string;
  maxDate?: string;
}

interface IUrlOptions {
  limit: number;
  baseUrl: string;
  loggedIn: boolean;
  page?: number;
}

interface IUrlDetailsOptions {
  baseUrl: string;
  loggedIn: boolean;
}

interface ISearchQuery {
  search: string;
  page: number;
  id?: string;
  identity?: IImageIdentity;
  order?: string;
  parsedSearch?: IParsedSearchQuery;
  meta?: Record<string, unknown>;
}

interface IParsedSearchQueryTag {
  tag: ITag;
}
interface IParsedSearchQueryOperator {
  operator: 'and' | 'or';
  left: IParsedSearchQuery;
  right: IParsedSearchQuery;
}
type IParsedSearchQuery = IParsedSearchQueryTag | IParsedSearchQueryOperator;

interface IGalleryQuery {
  id: string;
  page: number;
}

interface ITagsQuery {
  name: string;
  page?: number;
  limit?: number;
}

type MetaField =
  | { type: 'options'; options: (string | { value: string; label?: string })[]; default?: string }
  | { type: 'input'; parser?: (value: string) => unknown; default?: unknown }
  | { type: 'bool'; default?: boolean };

interface ITagFormat {
  case?: 'lower' | 'upper' | 'keep';
  wordSeparator?: string;
}

interface SearchFormat {
  and?: string;
  or?: { separator: string; prefix?: string };
  parenthesis?: boolean;
  precedence?: 'and' | 'or';
}

interface IEndpoint<T> {
  parseErrors?: boolean;
  url: (input: T, opts: IUrlOptions) => IRequest | IError | string;
  parse: (src: string, statusCode: number) => unknown;
}

interface GrabberHelper {
  makeArray(val: unknown, allowFalsy?: boolean): unknown[];
  regexMatch(regexp: string, src: string): Record<string, string> | undefined;
  regexMatches(regexp: string, src: string): Record<string, string>[];
  mapObject(obj: Record<string, unknown>, fn: (v: unknown) => unknown): Record<string, unknown>;
  mapFields(data: unknown, map: Record<string, string>): Record<string, unknown>;
  typedXML(val: unknown): unknown;
  countToInt(str: string): number | undefined;
  fileSizeToInt(str: string | number): number;
  fixPageUrl(url: string, page: number, previous: IPreviousSearch | undefined, pageTransformer?: (page: number) => number): string;
  pageUrl(page: number, previous: IPreviousSearch | undefined, limit: number, ifBelow: string, ifPrev: string, ifNext: string, pageTransformer?: (page: number) => number): string;
  regexToImages(regexp: string, src: string): IImage[];
  pick(obj: Record<string, unknown>, keys: string[]): Record<string, unknown>;
  regexToTags(regexp: string, src: string): ITag[];
  regexToPools(regexp: string, src: string): IPool[];
  regexToConst(key: string, regexp: string, src: string): string | undefined;
  visitSearch(
    search: IParsedSearchQuery,
    tag: (tag: ITag) => string,
    and: (left: string, right: string) => string,
    or: (left: string, right: string) => string,
  ): string;
  buildQueryParams(params: Record<string, string | number | boolean>): string;
  parseSearchQuery(query: string, metas: Record<string, MetaField>): Record<string, unknown>;
  parseXML(txt: string): unknown;
  parseHTML(html: string, fragment?: boolean): SourceHtmlDocument;
  htmlDecode(txt: string): string;
}

interface SourceHtmlElement {
  outerHTML(): string;
  innerHTML(): string;
  innerText(): string;
  tag(): string;
  attr(attr: string): string | undefined;
  path(): string;
  pathIds(): string[];
  parent(): SourceHtmlElement | null;
  find(css: string): SourceHtmlElement[];
}

declare const Grabber: GrabberHelper;
declare const console: {
  log: (...args: unknown[]) => void;
  debug: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
};
