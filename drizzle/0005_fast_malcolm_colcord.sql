CREATE TABLE `ai_call_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer,
	`agent_key` text NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`model` text DEFAULT '' NOT NULL,
	`user_input` text DEFAULT '' NOT NULL,
	`api_input_json` text DEFAULT '{}' NOT NULL,
	`output_text` text DEFAULT '' NOT NULL,
	`parsed_output_json` text DEFAULT '' NOT NULL,
	`error_message` text DEFAULT '' NOT NULL,
	`duration_ms` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_ai_call_logs_project_created` ON `ai_call_logs` (`project_id`,`created_at`);