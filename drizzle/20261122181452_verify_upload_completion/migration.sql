ALTER TABLE "documents" ADD COLUMN "uploaded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "actual_size_bytes" bigint;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "storage_etag" text;