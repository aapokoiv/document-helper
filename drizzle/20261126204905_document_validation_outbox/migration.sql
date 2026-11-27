CREATE TABLE "outbox_events" (
	"id" uuid PRIMARY KEY,
	"document_id" uuid NOT NULL,
	"routing_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "validation_reason" text;--> statement-breakpoint
CREATE INDEX "outbox_unpublished_idx" ON "outbox_events" ("created_at","id") WHERE "published_at" IS NULL;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_document_id_documents_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id");
--> statement-breakpoint
INSERT INTO "outbox_events" ("id", "document_id", "routing_key")
SELECT gen_random_uuid(), "id", 'document.uploaded.v1'
FROM "documents" WHERE "status" = 'uploaded' AND "actual_size_bytes" IS NOT NULL;
