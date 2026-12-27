DROP INDEX `click_rollups_dims_idx`;--> statement-breakpoint
ALTER TABLE `click_rollups` ADD `source` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `click_rollups` ADD `variant` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `click_rollups_dims_idx` ON `click_rollups` (`link_id`,`bucket`,`country`,`referrer_domain`,`browser`,`os`,`device_type`,`is_bot`,`source`,`variant`);--> statement-breakpoint
ALTER TABLE `clicks` ADD `source` text;--> statement-breakpoint
ALTER TABLE `clicks` ADD `variant` text;--> statement-breakpoint
ALTER TABLE `links` ADD `variants` text;--> statement-breakpoint
ALTER TABLE `links` ADD `starts_at` integer;--> statement-breakpoint
ALTER TABLE `links` ADD `max_clicks` integer;--> statement-breakpoint
ALTER TABLE `links` ADD `fallback_url` text;