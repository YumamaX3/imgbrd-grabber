/**
 * Database schema (Drizzle). SQLite is the default; the column types used here
 * are portable to Postgres except where noted. Migrations in database/migrations.
 */
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

const now = () => new Date().toISOString();

export const users = sqliteTable(
  'users',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    username: text('username').notNull(),
    displayName: text('display_name'),
    email: text('email'),
    passwordHash: text('password_hash'),
    role: text('role').notNull().default('admin'),
    oidcSubject: text('oidc_subject'),
    createdAt: text('created_at').notNull().$defaultFn(now),
    lastLoginAt: text('last_login_at'),
  },
  (t) => [uniqueIndex('users_username_uq').on(t.username)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: text('expires_at').notNull(),
    createdAt: text('created_at').notNull().$defaultFn(now),
    lastSeenAt: text('last_seen_at'),
    userAgent: text('user_agent'),
    ip: text('ip'),
  },
  (t) => [index('sessions_token_idx').on(t.tokenHash), index('sessions_user_idx').on(t.userId)],
);

export const apiTokens = sqliteTable(
  'api_tokens',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull(),
    scopes: text('scopes').notNull().default('[]'),
    lastUsedAt: text('last_used_at'),
    expiresAt: text('expires_at'),
    createdAt: text('created_at').notNull().$defaultFn(now),
  },
  (t) => [uniqueIndex('api_tokens_hash_uq').on(t.tokenHash)],
);

/** Key-value settings, JSON values, namespaced (app, ui, network, ...). */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull().$defaultFn(now),
});

export const sources = sqliteTable(
  'sources',
  {
    id: text('id').primaryKey(), // stable slug, e.g. "danbooru"
    name: text('name').notNull(),
    origin: text('origin').notNull().default('bundled'), // bundled | registry | custom
    registryId: text('registry_id'),
    version: text('version'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    codePath: text('code_path'),
    checksum: text('checksum'),
    sites: text('sites').notNull().default('[]'),
    icon: text('icon'),
    config: text('config').notNull().default('{}'),
    createdAt: text('created_at').notNull().$defaultFn(now),
    updatedAt: text('updated_at').notNull().$defaultFn(now),
  },
  (t) => [index('sources_enabled_idx').on(t.enabled)],
);

export const sourceRegistries = sqliteTable('source_registries', {
  id: text('id').primaryKey(),
  url: text('url').notNull(),
  name: text('name'),
  publicKey: text('public_key'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  lastCheckedAt: text('last_checked_at'),
  lastError: text('last_error'),
});

export const sourceCredentials = sqliteTable(
  'source_credentials',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sourceId: text('source_id').notNull().references(() => sources.id, { onDelete: 'cascade' }),
    authId: text('auth_id').notNull(),
    profile: text('profile').notNull().default('default'),
    // Encrypted at rest with SESSION_SECRET-derived key.
    secrets: text('secrets').notNull().default('{}'),
    cookies: text('cookies').notNull().default('{}'),
    updatedAt: text('updated_at').notNull().$defaultFn(now),
  },
  (t) => [uniqueIndex('source_cred_uq').on(t.sourceId, t.authId, t.profile)],
);

export const searchSessions = sqliteTable(
  'search_sessions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name'),
    query: text('query').notNull(),
    sourceIds: text('source_ids').notNull().default('[]'),
    filters: text('filters').notNull().default('{}'),
    status: text('status').notNull().default('idle'),
    resultCount: integer('result_count').notNull().default(0),
    createdAt: text('created_at').notNull().$defaultFn(now),
    lastRunAt: text('last_run_at'),
  },
  (t) => [index('search_sessions_created_idx').on(t.createdAt)],
);

export const searchHistory = sqliteTable(
  'search_history',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    query: text('query').notNull(),
    sourceIds: text('source_ids').notNull().default('[]'),
    resultCount: integer('result_count').notNull().default(0),
    durationMs: integer('duration_ms'),
    ranAt: text('ran_at').notNull().$defaultFn(now),
  },
  (t) => [index('search_history_ran_idx').on(t.ranAt)],
);

export const savedSearches = sqliteTable('saved_searches', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  query: text('query').notNull(),
  sourceIds: text('source_ids').notNull().default('[]'),
  filters: text('filters').notNull().default('{}'),
  group: text('group_name'),
  schedule: text('schedule'),
  createdAt: text('created_at').notNull().$defaultFn(now),
});

export const images = sqliteTable(
  'images',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sourceId: text('source_id').notNull(),
    sourceKey: text('source_key').notNull(), // <sourceId>:<id or md5>
    postId: text('post_id'),
    md5: text('md5'),
    pageUrl: text('page_url'),
    fileUrl: text('file_url'),
    previewUrl: text('preview_url'),
    ext: text('ext'),
    width: integer('width'),
    height: integer('height'),
    fileSize: integer('file_size'),
    rating: text('rating'),
    score: integer('score'),
    author: text('author'),
    createdAt: text('created_at'),
    tags: text('tags').notNull().default('[]'),
    tokens: text('tokens').notNull().default('{}'),
    raw: text('raw').notNull().default('{}'),
    firstSeenAt: text('first_seen_at').notNull().$defaultFn(now),
  },
  (t) => [
    uniqueIndex('images_source_key_uq').on(t.sourceId, t.sourceKey),
    index('images_md5_idx').on(t.md5),
    index('images_rating_idx').on(t.rating),
    index('images_created_idx').on(t.createdAt),
  ],
);

export const tags = sqliteTable(
  'tags',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    type: text('type'),
  },
  (t) => [uniqueIndex('tags_name_uq').on(t.name)],
);

export const imageTags = sqliteTable(
  'image_tags',
  {
    imageId: integer('image_id').notNull().references(() => images.id, { onDelete: 'cascade' }),
    tagId: integer('tag_id').notNull().references(() => tags.id, { onDelete: 'cascade' }),
  },
  (t) => [index('image_tags_tag_idx').on(t.tagId)],
);

export const downloadProfiles = sqliteTable('download_profiles', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  directory: text('directory'),
  filenameTemplate: text('filename_template').notNull().default('%md5%.%ext%'),
  extensionPrefs: text('extension_prefs').notNull().default('{}'),
  conversion: text('conversion').notNull().default('{}'),
  metadata: text('metadata').notNull().default('{}'),
  duplicatePolicy: text('duplicate_policy').notNull().default('skip'),
  concurrency: integer('concurrency').notNull().default(3),
  retry: text('retry').notNull().default('{}'),
  filters: text('filters').notNull().default('{}'),
  sourceRestrictions: text('source_restrictions').notNull().default('[]'),
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull().$defaultFn(now),
});

/** Durable job queue: one row per unit of background work. */
export const jobs = sqliteTable(
  'jobs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    kind: text('kind').notNull().default('download'), // download | automation | monitor | library-scan
    state: text('state').notNull().default('pending'),
    sourceId: text('source_id'),
    imageKey: text('image_key'),
    imageId: integer('image_id'),
    md5: text('md5'),
    fileUrl: text('file_url'),
    pageUrl: text('page_url'),
    targetPath: text('target_path'),
    partPath: text('part_path'),
    profileId: integer('profile_id'),
    priority: integer('priority').notNull().default(0),
    attempt: integer('attempt').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    bytesTotal: integer('bytes_total'),
    bytesDone: integer('bytes_done').notNull().default(0),
    speedBps: integer('speed_bps'),
    etag: text('etag'),
    lastError: text('last_error'),
    payload: text('payload').notNull().default('{}'),
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: text('lease_expires_at'),
    nextAttemptAt: text('next_attempt_at'),
    createdAt: text('created_at').notNull().$defaultFn(now),
    startedAt: text('started_at'),
    finishedAt: text('finished_at'),
  },
  (t) => [
    index('jobs_state_idx').on(t.state, t.priority),
    index('jobs_source_idx').on(t.sourceId),
    index('jobs_lease_idx').on(t.leaseExpiresAt),
  ],
);

export const downloadAttempts = sqliteTable(
  'download_attempts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    jobId: integer('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
    attempt: integer('attempt').notNull(),
    status: text('status').notNull(),
    error: text('error'),
    bytes: integer('bytes'),
    durationMs: integer('duration_ms'),
    at: text('at').notNull().$defaultFn(now),
  },
  (t) => [index('attempts_job_idx').on(t.jobId)],
);

export const libraryFiles = sqliteTable(
  'library_files',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    path: text('path').notNull(),
    pathKey: text('path_key').notNull(),
    size: integer('size').notNull(),
    mtimeMs: integer('mtime_ms').notNull(),
    ext: text('ext'),
    md5: text('md5'),
    sha256: text('sha256'),
    phash: text('phash'),
    width: integer('width'),
    height: integer('height'),
    sourceId: text('source_id'),
    imageKey: text('image_key'),
    jobId: integer('job_id'),
    deletedAt: text('deleted_at'),
    indexedAt: text('indexed_at').notNull().$defaultFn(now),
  },
  (t) => [
    uniqueIndex('library_path_uq').on(t.pathKey),
    index('library_md5_idx').on(t.md5),
    index('library_sha_idx').on(t.sha256),
    index('library_source_idx').on(t.sourceId),
  ],
);

export const favorites = sqliteTable('favorites', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name'),
  tags: text('tags').notNull(),
  group: text('group_name'),
  thumbnail: text('thumbnail'),
  profileId: integer('profile_id'),
  lastViewedAt: text('last_viewed_at'),
  createdAt: text('created_at').notNull().$defaultFn(now),
});

export const monitors = sqliteTable(
  'monitors',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    query: text('query').notNull(),
    sourceIds: text('source_ids').notNull().default('[]'),
    intervalMinutes: integer('interval_minutes').notNull().default(60),
    profileId: integer('profile_id'),
    autoDownload: integer('auto_download', { mode: 'boolean' }).notNull().default(false),
    maxItemsPerRun: integer('max_items_per_run').notNull().default(100),
    delayNewMinutes: integer('delay_new_minutes').notNull().default(0),
    notificationPolicy: text('notification_policy').notNull().default('{}'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    cursorDate: text('cursor_date'),
    cursorId: text('cursor_id'),
    lastRunAt: text('last_run_at'),
    lastSuccessAt: text('last_success_at'),
    nextRunAt: text('next_run_at'),
    createdAt: text('created_at').notNull().$defaultFn(now),
  },
  (t) => [index('monitors_next_idx').on(t.enabled, t.nextRunAt)],
);

export const monitorExecutions = sqliteTable(
  'monitor_executions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    monitorId: integer('monitor_id').notNull().references(() => monitors.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('running'),
    startedAt: text('started_at').notNull().$defaultFn(now),
    finishedAt: text('finished_at'),
    newCount: integer('new_count').notNull().default(0),
    downloadedCount: integer('downloaded_count').notNull().default(0),
    errorCount: integer('error_count').notNull().default(0),
    durationMs: integer('duration_ms'),
    error: text('error'),
  },
  (t) => [index('exec_monitor_idx').on(t.monitorId, t.startedAt)],
);

export const automations = sqliteTable('automations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  definition: text('definition').notNull().default('{}'),
  createdAt: text('created_at').notNull().$defaultFn(now),
  updatedAt: text('updated_at').notNull().$defaultFn(now),
});

export const automationExecutions = sqliteTable(
  'automation_executions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    automationId: integer('automation_id').notNull().references(() => automations.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('running'),
    startedAt: text('started_at').notNull().$defaultFn(now),
    finishedAt: text('finished_at'),
    steps: text('steps').notNull().default('[]'),
    error: text('error'),
  },
  (t) => [index('autexec_auto_idx').on(t.automationId, t.startedAt)],
);

export const notifications = sqliteTable('notifications', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  channel: text('channel').notNull(),
  name: text('name').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  config: text('config').notNull().default('{}'),
  events: text('events').notNull().default('[]'),
  createdAt: text('created_at').notNull().$defaultFn(now),
});

export const systemEvents = sqliteTable(
  'system_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    level: text('level').notNull().default('info'),
    category: text('category').notNull(),
    message: text('message').notNull(),
    data: text('data').notNull().default('{}'),
    at: text('at').notNull().$defaultFn(now),
  },
  (t) => [index('events_at_idx').on(t.at), index('events_cat_idx').on(t.category)],
);

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    actor: text('actor'),
    action: text('action').notNull(),
    entity: text('entity'),
    entityId: text('entity_id'),
    ip: text('ip'),
    detail: text('detail').notNull().default('{}'),
    at: text('at').notNull().$defaultFn(now),
  },
  (t) => [index('audit_at_idx').on(t.at)],
);

export const sourceHealth = sqliteTable('source_health', {
  sourceId: text('source_id').primaryKey(),
  requests: integer('requests').notNull().default(0),
  errors: integer('errors').notNull().default(0),
  avgMs: real('avg_ms').notNull().default(0),
  lastOkAt: text('last_ok_at'),
  lastErrorAt: text('last_error_at'),
  lastError: text('last_error'),
  rateLimitedAt: text('rate_limited_at'),
  authOk: integer('auth_ok', { mode: 'boolean' }),
  updatedAt: text('updated_at').notNull().$defaultFn(now),
});

export const statsDaily = sqliteTable(
  'stats_daily',
  {
    day: text('day').notNull(),
    metric: text('metric').notNull(),
    sourceId: text('source_id').notNull().default(''),
    value: integer('value').notNull().default(0),
  },
  (t) => [uniqueIndex('stats_uq').on(t.day, t.metric, t.sourceId)],
);
