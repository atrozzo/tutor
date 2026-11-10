CREATE TABLE `topic_progress` (
	`student_id` integer NOT NULL,
	`topic_id` integer NOT NULL,
	`status` text NOT NULL,
	`best_score` integer,
	`quiz_attempts` integer DEFAULT 0 NOT NULL,
	`started_at` integer NOT NULL,
	`last_activity_at` integer NOT NULL,
	`passed_at` integer,
	PRIMARY KEY(`student_id`, `topic_id`),
	FOREIGN KEY (`student_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `progress_activity_idx` ON `topic_progress` (`student_id`,`last_activity_at`);