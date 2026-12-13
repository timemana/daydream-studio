CREATE TABLE `provider_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`provider` text DEFAULT 'OpenAI 兼容接口' NOT NULL,
	`base_url` text DEFAULT '' NOT NULL,
	`api_key` text DEFAULT '' NOT NULL,
	`default_model` text DEFAULT '' NOT NULL,
	`idea_model` text DEFAULT '' NOT NULL,
	`author_model` text DEFAULT '' NOT NULL,
	`librarian_model` text DEFAULT '' NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
