CREATE TABLE "document_summaries" (
	"extraction_event_id" uuid PRIMARY KEY,
	"document_id" uuid NOT NULL,
	"storage_bucket" text NOT NULL,
	"storage_key" text NOT NULL,
	"completed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "details" jsonb;--> statement-breakpoint
CREATE INDEX "document_summaries_document_idx" ON "document_summaries" ("document_id");--> statement-breakpoint
ALTER TABLE "document_summaries" ADD CONSTRAINT "document_summaries_document_id_documents_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id");