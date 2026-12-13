CREATE TABLE `worldbuilding_drafts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` integer NOT NULL,
	`project_id` integer NOT NULL,
	`category` text NOT NULL,
	`name` text NOT NULL,
	`summary` text NOT NULL,
	`relations_json` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`source_task` text DEFAULT '' NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `worldbuilding_runs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_worldbuilding_drafts_run_category_name` ON `worldbuilding_drafts` (`run_id`,`category`,`name`);--> statement-breakpoint
CREATE INDEX `idx_worldbuilding_drafts_project_status` ON `worldbuilding_drafts` (`project_id`,`status`);--> statement-breakpoint
CREATE TABLE `worldbuilding_messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` integer NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `worldbuilding_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_worldbuilding_messages_run_created` ON `worldbuilding_messages` (`run_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `worldbuilding_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`goal` text NOT NULL,
	`brief_json` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`phase` text DEFAULT '理解目标' NOT NULL,
	`decisions_json` text DEFAULT '[]' NOT NULL,
	`questions_json` text DEFAULT '[]' NOT NULL,
	`step_count` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_worldbuilding_runs_project_updated` ON `worldbuilding_runs` (`project_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `worldbuilding_tasks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` integer NOT NULL,
	`position` integer NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`result_summary` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `worldbuilding_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_worldbuilding_tasks_run_position` ON `worldbuilding_tasks` (`run_id`,`position`);