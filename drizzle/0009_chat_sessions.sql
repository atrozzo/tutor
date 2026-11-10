CREATE TABLE `chat_sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`student_id` integer NOT NULL,
	`topic_id` integer NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`summary` text,
	FOREIGN KEY (`student_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `chat_sessions_student_topic_idx` ON `chat_sessions` (`student_id`,`topic_id`,`id`);--> statement-breakpoint
ALTER TABLE `chat_messages` ADD `session_id` integer REFERENCES chat_sessions(id);--> statement-breakpoint
-- Backfill: existing conversations become one open session per student and topic.
INSERT INTO `chat_sessions` (`student_id`, `topic_id`, `started_at`)
  SELECT `student_id`, `topic_id`, min(`created_at`) FROM `chat_messages` GROUP BY `student_id`, `topic_id`;--> statement-breakpoint
UPDATE `chat_messages` SET `session_id` = (
  SELECT s.`id` FROM `chat_sessions` s
  WHERE s.`student_id` = `chat_messages`.`student_id` AND s.`topic_id` = `chat_messages`.`topic_id`
) WHERE `session_id` IS NULL;
