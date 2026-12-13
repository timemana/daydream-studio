CREATE UNIQUE INDEX `idx_chapters_project_number` ON `chapters` (`project_id`,`chapter_number`);--> statement-breakpoint
CREATE INDEX `idx_codex_project_category` ON `codex_entries` (`project_id`,`category`);--> statement-breakpoint
CREATE INDEX `idx_threads_project_status` ON `plot_threads` (`project_id`,`status`);