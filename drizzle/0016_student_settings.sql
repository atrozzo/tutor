CREATE TABLE `student_settings` (
	`student_id` integer PRIMARY KEY NOT NULL,
	`voice_mode` text DEFAULT 'voice' NOT NULL,
	`voice_uri` text,
	`rate` real DEFAULT 1 NOT NULL,
	`auto_send` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`student_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
