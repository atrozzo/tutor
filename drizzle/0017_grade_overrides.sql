CREATE TABLE `grade_overrides` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`quiz_id` integer NOT NULL,
	`question_id` integer NOT NULL,
	`ai_score` integer NOT NULL,
	`previous_score` integer NOT NULL,
	`new_score` integer NOT NULL,
	`note` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`quiz_id`) REFERENCES `quizzes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`question_id`) REFERENCES `quiz_questions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `grade_overrides_question_idx` ON `grade_overrides` (`question_id`,`id`);--> statement-breakpoint
ALTER TABLE `quiz_answers` ADD `ai_score` integer;--> statement-breakpoint
ALTER TABLE `quiz_answers` ADD `parent_note` text;