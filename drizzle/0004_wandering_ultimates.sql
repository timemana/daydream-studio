CREATE TABLE `agent_settings` (
	`agent_key` text PRIMARY KEY NOT NULL,
	`system_prompt` text NOT NULL,
	`temperature` real DEFAULT 0.7 NOT NULL,
	`reasoning_effort` text DEFAULT 'medium' NOT NULL,
	`max_output_tokens` integer DEFAULT 4096 NOT NULL,
	`stream` integer DEFAULT true NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
