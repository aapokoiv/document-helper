import { bigint, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

export const documents = pgTable('documents', {
  id: uuid('id').primaryKey(),
  filename: text('filename').notNull(),
  contentType: text('content_type').notNull(),
  expectedSizeBytes: bigint('expected_size_bytes', { mode: 'number' }).notNull(),
  storageKey: text('storage_key').notNull().unique(),
  status: text('status', { enum: ['pending_upload', 'uploaded'] }).notNull().default('pending_upload'),
  uploadExpiresAt: timestamp('upload_expires_at', { withTimezone: true }).notNull(),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true }),
  actualSizeBytes: bigint('actual_size_bytes', { mode: 'number' }),
  storageEtag: text('storage_etag'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

type Document = typeof documents.$inferSelect
type PendingDocument = Omit<typeof documents.$inferInsert, 'status' | 'uploadedAt' | 'actualSizeBytes' | 'storageEtag'>
type VerifiedUpload = {
  uploadedAt: Date
  actualSizeBytes: number
  storageEtag: string | null
}

export interface DocumentRepository {
  create(document: PendingDocument): Promise<void>
  findById(id: string): Promise<Document | undefined>
  markUploaded(id: string, upload: VerifiedUpload): Promise<boolean>
}
