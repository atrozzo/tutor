CREATE TABLE `document_texts` (
	`document_id` integer PRIMARY KEY NOT NULL,
	`text` text NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `documents` ADD `extraction_status` text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE `documents` ADD `page_count` integer;--> statement-breakpoint
ALTER TABLE `documents` ADD `char_count` integer;--> statement-breakpoint
ALTER TABLE `documents` ADD `extraction_error` text;--> statement-breakpoint
ALTER TABLE `documents` ADD `extracted_at` integer;