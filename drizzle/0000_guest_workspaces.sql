CREATE TABLE `guests` (
	`id` text PRIMARY KEY NOT NULL,
	`state` text NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `guests_expiry` ON `guests` (`expires`);--> statement-breakpoint
CREATE TABLE `reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`guest` text NOT NULL,
	`content` text NOT NULL,
	`expires` integer NOT NULL,
	FOREIGN KEY (`guest`) REFERENCES `guests`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `reviews_owner` ON `reviews` (`guest`,`expires`);--> statement-breakpoint
CREATE INDEX `reviews_expiry` ON `reviews` (`expires`);--> statement-breakpoint
CREATE TABLE `usage` (
	`bucket` text PRIMARY KEY NOT NULL,
	`calls` integer NOT NULL,
	`expires` integer NOT NULL
);
