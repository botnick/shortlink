CREATE TABLE `link_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`link_id` text NOT NULL,
	`user_id` text,
	`action` text NOT NULL,
	`fields` text NOT NULL,
	`from_url` text,
	`to_url` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`link_id`) REFERENCES `links`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `link_events_link_idx` ON `link_events` (`link_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `link_events_created_idx` ON `link_events` (`created_at`);--> statement-breakpoint
CREATE TABLE `utm_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`params` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `utm_templates_user_idx` ON `utm_templates` (`user_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `domains` ADD `root_url` text;--> statement-breakpoint
ALTER TABLE `domains` ADD `not_found_url` text;--> statement-breakpoint
ALTER TABLE `links` ADD `rules` text;--> statement-breakpoint
ALTER TABLE `links` ADD `forward_query` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `links` ADD `public_stats` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `links` ADD `note` text;--> statement-breakpoint
ALTER TABLE `links` ADD `archived_at` integer;