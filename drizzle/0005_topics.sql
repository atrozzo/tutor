CREATE TABLE `ai_usage` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`feature` text NOT NULL,
	`model` text NOT NULL,
	`input_tokens` integer NOT NULL,
	`output_tokens` integer NOT NULL,
	`cache_read_tokens` integer DEFAULT 0 NOT NULL,
	`cache_write_tokens` integer DEFAULT 0 NOT NULL,
	`subject_id` integer,
	`student_id` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `topics` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`subject_id` integer NOT NULL,
	`position` integer NOT NULL,
	`title` text NOT NULL,
	`objectives` text NOT NULL,
	`source_refs` text NOT NULL,
	`source_text` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`published_at` integer,
	FOREIGN KEY (`subject_id`) REFERENCES `subjects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `topics_subject_idx` ON `topics` (`subject_id`,`status`,`position`);--> statement-breakpoint
ALTER TABLE `subjects` ADD `topic_gen_status` text DEFAULT 'idle' NOT NULL;--> statement-breakpoint
ALTER TABLE `subjects` ADD `topic_gen_error` text;--> statement-breakpoint
ALTER TABLE `subjects` ADD `topics_generated_at` integer;