ALTER TABLE `quiz_answers` ADD `score` integer;--> statement-breakpoint
ALTER TABLE `quiz_answers` ADD `feedback` text;--> statement-breakpoint
ALTER TABLE `quizzes` ADD `score` integer;--> statement-breakpoint
ALTER TABLE `quizzes` ADD `max_score` integer;--> statement-breakpoint
ALTER TABLE `quizzes` ADD `percent` integer;--> statement-breakpoint
ALTER TABLE `quizzes` ADD `passed` integer;--> statement-breakpoint
ALTER TABLE `quizzes` ADD `graded_at` integer;--> statement-breakpoint
ALTER TABLE `quizzes` ADD `grade_error` text;