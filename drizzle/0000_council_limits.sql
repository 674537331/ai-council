CREATE TABLE `council_continuation` (
	`token` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`mode` text NOT NULL,
	`round` integer NOT NULL,
	`total` integer NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_council_continuation_expires` ON `council_continuation` (`expires`);--> statement-breakpoint
CREATE TABLE `council_quota` (
	`minute` integer PRIMARY KEY NOT NULL,
	`calls` integer NOT NULL
);
