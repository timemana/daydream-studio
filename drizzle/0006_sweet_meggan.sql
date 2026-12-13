CREATE TABLE `chapter_memories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`chapter_id` integer NOT NULL,
	`chapter_number` integer NOT NULL,
	`summary` text NOT NULL,
	`events_json` text DEFAULT '[]' NOT NULL,
	`entities_json` text DEFAULT '[]' NOT NULL,
	`state_changes_json` text DEFAULT '[]' NOT NULL,
	`knowledge_changes_json` text DEFAULT '[]' NOT NULL,
	`thread_updates_json` text DEFAULT '[]' NOT NULL,
	`unresolved_json` text DEFAULT '[]' NOT NULL,
	`keywords_json` text DEFAULT '[]' NOT NULL,
	`search_text` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`chapter_id`) REFERENCES `chapters`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_chapter_memories_chapter` ON `chapter_memories` (`chapter_id`);--> statement-breakpoint
CREATE INDEX `idx_chapter_memories_project_number` ON `chapter_memories` (`project_id`,`chapter_number`);--> statement-breakpoint
CREATE TABLE `story_summaries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`level` text NOT NULL,
	`group_key` text NOT NULL,
	`title` text NOT NULL,
	`start_chapter` integer DEFAULT 1 NOT NULL,
	`end_chapter` integer DEFAULT 1 NOT NULL,
	`summary` text NOT NULL,
	`entities_json` text DEFAULT '[]' NOT NULL,
	`keywords_json` text DEFAULT '[]' NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_story_summaries_project_level_group` ON `story_summaries` (`project_id`,`level`,`group_key`);--> statement-breakpoint
CREATE INDEX `idx_story_summaries_project_level` ON `story_summaries` (`project_id`,`level`);