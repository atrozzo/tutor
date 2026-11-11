CREATE TABLE `quiz_answers` (
	`question_id` integer PRIMARY KEY NOT NULL,
	`quiz_id` integer NOT NULL,
	`selected_option` integer,
	`text` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`question_id`) REFERENCES `quiz_questions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`quiz_id`) REFERENCES `quizzes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `quizzes` ADD `submitted_at` integer;