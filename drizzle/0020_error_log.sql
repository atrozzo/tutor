CREATE TABLE `error_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` integer NOT NULL,
	`level` text NOT NULL,
	`source` text NOT NULL,
	`request_id` text,
	`name` text NOT NULL,
	`message` text NOT NULL,
	`status` integer,
	`student_id` integer
);
--> statement-breakpoint
CREATE INDEX `error_log_created_idx` ON `error_log` (`created_at`);