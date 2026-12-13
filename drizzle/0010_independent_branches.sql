CREATE TABLE `branch_points` (
	`project_id` integer NOT NULL,
	`seq` integer NOT NULL,
	`kind` text NOT NULL,
	`chapter_number` integer NOT NULL,
	`label` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`project_id`, `seq`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_point_chapter` ON `branch_points` (`project_id`,`chapter_number`) WHERE kind = 'chapter';--> statement-breakpoint
CREATE TABLE `idea_sessions` (
	`chapter_id` integer PRIMARY KEY NOT NULL,
	`messages_json` text DEFAULT '[]' NOT NULL,
	`candidates_json` text DEFAULT '[]' NOT NULL,
	FOREIGN KEY (`chapter_id`) REFERENCES `chapters`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `point_records` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`seq` integer NOT NULL,
	`kind` text NOT NULL,
	`chapter_number` integer DEFAULT 0 NOT NULL,
	`payload` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_point_records` ON `point_records` (`project_id`,`seq`,`kind`);--> statement-breakpoint
CREATE TABLE `story_branches` (
	`project_id` integer PRIMARY KEY NOT NULL,
	`book_id` integer NOT NULL,
	`name` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`origin` text DEFAULT '' NOT NULL,
	`is_main` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_branch_name` ON `story_branches` (`book_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_book_main` ON `story_branches` (`book_id`) WHERE is_main = 1;