ALTER TABLE `worldbuilding_drafts` ADD `operation` text DEFAULT 'create' NOT NULL;--> statement-breakpoint
ALTER TABLE `worldbuilding_drafts` ADD `target_entry_id` integer REFERENCES codex_entries(id);--> statement-breakpoint
ALTER TABLE `worldbuilding_drafts` ADD `impact` text DEFAULT '' NOT NULL;