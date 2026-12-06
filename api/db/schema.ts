import { bigint, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import type { DocumentEventType, SummaryEventDetails } from '../messaging/events'

export const documents = pgTable('documents', {
  id: uuid('id').primaryKey(),
  filename: text('filename').notNull(),
  contentType: text('content_type').notNull(),
  expectedSizeBytes: bigint('expected_size_bytes', { mode: 'number' }).notNull(),
  storageKey: text('storage_key').notNull().unique(),
  status: text('status', { enum: ['pending_upload', 'uploaded', 'validated', 'rejected', 'validation_failed'] }).notNull().default('pending_upload'),
  uploadExpiresAt: timestamp('upload_expires_at', { withTimezone: true }).notNull(),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true }),
  actualSizeBytes: bigint('actual_size_bytes', { mode: 'number' }),
  storageEtag: text('storage_etag'),
  validationReason: text('validation_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const outboxEvents = pgTable('outbox_events', {
  id: uuid('id').primaryKey(),
  documentId: uuid('document_id').notNull().references(() => documents.id),
  routingKey: text('routing_key').$type<DocumentEventType>().notNull(),
  details: jsonb('details').$type<SummaryEventDetails>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  publishedAt: timestamp('published_at', { withTimezone: true }),
}, table => [index('outbox_unpublished_idx').on(table.createdAt, table.id).where(sql`${table.publishedAt} IS NULL`)])

export const documentSummaries = pgTable('document_summaries', {
  extractionEventId: uuid('extraction_event_id').primaryKey(),
  documentId: uuid('document_id').notNull().references(() => documents.id),
  storageBucket: text('storage_bucket').notNull(),
  storageKey: text('storage_key').notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }).notNull(),
}, table => [index('document_summaries_document_idx').on(table.documentId)])

export type Document = typeof documents.$inferSelect
export type ValidationResult =
  | { status: 'validated' }
  | { status: 'rejected' | 'validation_failed', reason: string }

type PendingDocument = Pick<typeof documents.$inferInsert, 'id' | 'filename' | 'contentType' | 'expectedSizeBytes' | 'storageKey' | 'uploadExpiresAt'>
type VerifiedUpload = {
  uploadedAt: Date
  actualSizeBytes: number
  storageEtag: string
}

export interface DocumentRepository {
  create(document: PendingDocument): Promise<void>
  findById(id: string): Promise<Document | undefined>
  markUploaded(id: string, upload: VerifiedUpload): Promise<Document['status'] | undefined>
}
