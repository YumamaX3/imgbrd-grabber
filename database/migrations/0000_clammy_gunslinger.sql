CREATE TABLE `api_tokens` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`scopes` text DEFAULT '[]' NOT NULL,
	`last_used_at` text,
	`expires_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_tokens_hash_uq` ON `api_tokens` (`token_hash`);--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`actor` text,
	`action` text NOT NULL,
	`entity` text,
	`entity_id` text,
	`ip` text,
	`detail` text DEFAULT '{}' NOT NULL,
	`at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `audit_at_idx` ON `audit_log` (`at`);--> statement-breakpoint
CREATE TABLE `automation_executions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`automation_id` integer NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`steps` text DEFAULT '[]' NOT NULL,
	`error` text,
	FOREIGN KEY (`automation_id`) REFERENCES `automations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `autexec_auto_idx` ON `automation_executions` (`automation_id`,`started_at`);--> statement-breakpoint
CREATE TABLE `automations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`definition` text DEFAULT '{}' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `download_attempts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job_id` integer NOT NULL,
	`attempt` integer NOT NULL,
	`status` text NOT NULL,
	`error` text,
	`bytes` integer,
	`duration_ms` integer,
	`at` text NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `attempts_job_idx` ON `download_attempts` (`job_id`);--> statement-breakpoint
CREATE TABLE `download_profiles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`directory` text,
	`filename_template` text DEFAULT '%md5%.%ext%' NOT NULL,
	`extension_prefs` text DEFAULT '{}' NOT NULL,
	`conversion` text DEFAULT '{}' NOT NULL,
	`metadata` text DEFAULT '{}' NOT NULL,
	`duplicate_policy` text DEFAULT 'skip' NOT NULL,
	`concurrency` integer DEFAULT 3 NOT NULL,
	`retry` text DEFAULT '{}' NOT NULL,
	`filters` text DEFAULT '{}' NOT NULL,
	`source_restrictions` text DEFAULT '[]' NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `favorites` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text,
	`tags` text NOT NULL,
	`group_name` text,
	`thumbnail` text,
	`profile_id` integer,
	`last_viewed_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `image_tags` (
	`image_id` integer NOT NULL,
	`tag_id` integer NOT NULL,
	FOREIGN KEY (`image_id`) REFERENCES `images`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `image_tags_tag_idx` ON `image_tags` (`tag_id`);--> statement-breakpoint
CREATE TABLE `images` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_id` text NOT NULL,
	`source_key` text NOT NULL,
	`post_id` text,
	`md5` text,
	`page_url` text,
	`file_url` text,
	`preview_url` text,
	`ext` text,
	`width` integer,
	`height` integer,
	`file_size` integer,
	`rating` text,
	`score` integer,
	`author` text,
	`created_at` text,
	`tags` text DEFAULT '[]' NOT NULL,
	`tokens` text DEFAULT '{}' NOT NULL,
	`raw` text DEFAULT '{}' NOT NULL,
	`first_seen_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `images_source_key_uq` ON `images` (`source_id`,`source_key`);--> statement-breakpoint
CREATE INDEX `images_md5_idx` ON `images` (`md5`);--> statement-breakpoint
CREATE INDEX `images_rating_idx` ON `images` (`rating`);--> statement-breakpoint
CREATE INDEX `images_created_idx` ON `images` (`created_at`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text DEFAULT 'download' NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`source_id` text,
	`image_key` text,
	`image_id` integer,
	`md5` text,
	`file_url` text,
	`page_url` text,
	`target_path` text,
	`part_path` text,
	`profile_id` integer,
	`priority` integer DEFAULT 0 NOT NULL,
	`attempt` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer DEFAULT 5 NOT NULL,
	`bytes_total` integer,
	`bytes_done` integer DEFAULT 0 NOT NULL,
	`speed_bps` integer,
	`etag` text,
	`last_error` text,
	`payload` text DEFAULT '{}' NOT NULL,
	`lease_owner` text,
	`lease_expires_at` text,
	`next_attempt_at` text,
	`created_at` text NOT NULL,
	`started_at` text,
	`finished_at` text
);
--> statement-breakpoint
CREATE INDEX `jobs_state_idx` ON `jobs` (`state`,`priority`);--> statement-breakpoint
CREATE INDEX `jobs_source_idx` ON `jobs` (`source_id`);--> statement-breakpoint
CREATE INDEX `jobs_lease_idx` ON `jobs` (`lease_expires_at`);--> statement-breakpoint
CREATE TABLE `library_files` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`path` text NOT NULL,
	`path_key` text NOT NULL,
	`size` integer NOT NULL,
	`mtime_ms` integer NOT NULL,
	`ext` text,
	`md5` text,
	`sha256` text,
	`phash` text,
	`width` integer,
	`height` integer,
	`source_id` text,
	`image_key` text,
	`job_id` integer,
	`deleted_at` text,
	`indexed_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `library_path_uq` ON `library_files` (`path_key`);--> statement-breakpoint
CREATE INDEX `library_md5_idx` ON `library_files` (`md5`);--> statement-breakpoint
CREATE INDEX `library_sha_idx` ON `library_files` (`sha256`);--> statement-breakpoint
CREATE INDEX `library_source_idx` ON `library_files` (`source_id`);--> statement-breakpoint
CREATE TABLE `monitor_executions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`monitor_id` integer NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`new_count` integer DEFAULT 0 NOT NULL,
	`downloaded_count` integer DEFAULT 0 NOT NULL,
	`error_count` integer DEFAULT 0 NOT NULL,
	`duration_ms` integer,
	`error` text,
	FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `exec_monitor_idx` ON `monitor_executions` (`monitor_id`,`started_at`);--> statement-breakpoint
CREATE TABLE `monitors` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`query` text NOT NULL,
	`source_ids` text DEFAULT '[]' NOT NULL,
	`interval_minutes` integer DEFAULT 60 NOT NULL,
	`profile_id` integer,
	`auto_download` integer DEFAULT false NOT NULL,
	`max_items_per_run` integer DEFAULT 100 NOT NULL,
	`delay_new_minutes` integer DEFAULT 0 NOT NULL,
	`notification_policy` text DEFAULT '{}' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`cursor_date` text,
	`cursor_id` text,
	`last_run_at` text,
	`last_success_at` text,
	`next_run_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `monitors_next_idx` ON `monitors` (`enabled`,`next_run_at`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`channel` text NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`config` text DEFAULT '{}' NOT NULL,
	`events` text DEFAULT '[]' NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `saved_searches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`query` text NOT NULL,
	`source_ids` text DEFAULT '[]' NOT NULL,
	`filters` text DEFAULT '{}' NOT NULL,
	`group_name` text,
	`schedule` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `search_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`query` text NOT NULL,
	`source_ids` text DEFAULT '[]' NOT NULL,
	`result_count` integer DEFAULT 0 NOT NULL,
	`duration_ms` integer,
	`ran_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `search_history_ran_idx` ON `search_history` (`ran_at`);--> statement-breakpoint
CREATE TABLE `search_sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text,
	`query` text NOT NULL,
	`source_ids` text DEFAULT '[]' NOT NULL,
	`filters` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'idle' NOT NULL,
	`result_count` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`last_run_at` text
);
--> statement-breakpoint
CREATE INDEX `search_sessions_created_idx` ON `search_sessions` (`created_at`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	`last_seen_at` text,
	`user_agent` text,
	`ip` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sessions_token_idx` ON `sessions` (`token_hash`);--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `source_credentials` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_id` text NOT NULL,
	`auth_id` text NOT NULL,
	`profile` text DEFAULT 'default' NOT NULL,
	`secrets` text DEFAULT '{}' NOT NULL,
	`cookies` text DEFAULT '{}' NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `source_cred_uq` ON `source_credentials` (`source_id`,`auth_id`,`profile`);--> statement-breakpoint
CREATE TABLE `source_health` (
	`source_id` text PRIMARY KEY NOT NULL,
	`requests` integer DEFAULT 0 NOT NULL,
	`errors` integer DEFAULT 0 NOT NULL,
	`avg_ms` real DEFAULT 0 NOT NULL,
	`last_ok_at` text,
	`last_error_at` text,
	`last_error` text,
	`rate_limited_at` text,
	`auth_ok` integer,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `source_registries` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`name` text,
	`public_key` text,
	`enabled` integer DEFAULT true NOT NULL,
	`last_checked_at` text,
	`last_error` text
);
--> statement-breakpoint
CREATE TABLE `sources` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`origin` text DEFAULT 'bundled' NOT NULL,
	`registry_id` text,
	`version` text,
	`enabled` integer DEFAULT true NOT NULL,
	`code_path` text,
	`checksum` text,
	`sites` text DEFAULT '[]' NOT NULL,
	`icon` text,
	`config` text DEFAULT '{}' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `sources_enabled_idx` ON `sources` (`enabled`);--> statement-breakpoint
CREATE TABLE `stats_daily` (
	`day` text NOT NULL,
	`metric` text NOT NULL,
	`source_id` text DEFAULT '' NOT NULL,
	`value` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stats_uq` ON `stats_daily` (`day`,`metric`,`source_id`);--> statement-breakpoint
CREATE TABLE `system_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`level` text DEFAULT 'info' NOT NULL,
	`category` text NOT NULL,
	`message` text NOT NULL,
	`data` text DEFAULT '{}' NOT NULL,
	`at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `events_at_idx` ON `system_events` (`at`);--> statement-breakpoint
CREATE INDEX `events_cat_idx` ON `system_events` (`category`);--> statement-breakpoint
CREATE TABLE `tags` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`type` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_name_uq` ON `tags` (`name`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`display_name` text,
	`email` text,
	`password_hash` text,
	`role` text DEFAULT 'admin' NOT NULL,
	`oidc_subject` text,
	`created_at` text NOT NULL,
	`last_login_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_uq` ON `users` (`username`);