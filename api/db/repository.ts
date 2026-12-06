import { randomUUID } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { Pool } from 'pg'
import { documents, documentSummaries, outboxEvents, type DocumentRepository, type ValidationResult } from './schema.js'
import { summarizedEvent, uploadedEvent, validatedEvent, type SummaryEventDetails } from '../messaging/events'

export const createDocumentRepository = (pool: Pool) => {
  const db = drizzle({ client: pool })
  return {
    async create(document) {
      await db.insert(documents).values(document)
    },
    async findById(id) {
      const [document] = await db.select().from(documents).where(eq(documents.id, id))
      return document
    },
    async markUploaded(id, upload) {
      return db.transaction(async tx => {
        const [updated] = await tx.update(documents)
          .set({ ...upload, status: 'uploaded' })
          .where(and(eq(documents.id, id), eq(documents.status, 'pending_upload')))
          .returning({ status: documents.status })
        if (updated) {
          await tx.insert(outboxEvents).values({ id: randomUUID(), documentId: id, routingKey: uploadedEvent })
          return updated.status
        }
        const [current] = await tx.select({ status: documents.status }).from(documents).where(eq(documents.id, id))
        return current?.status
      })
    },
    async finishValidation(id: string, result: ValidationResult) {
      return db.transaction(async tx => {
        const [updated] = await tx.update(documents)
          .set({ status: result.status, validationReason: 'reason' in result ? result.reason : null })
          .where(and(eq(documents.id, id), eq(documents.status, 'uploaded')))
          .returning({ id: documents.id })
        if (updated && result.status === 'validated') {
          await tx.insert(outboxEvents).values({ id: randomUUID(), documentId: id, routingKey: validatedEvent })
        }
        return !!updated
      })
    },
  } satisfies DocumentRepository & { finishValidation(id: string, result: ValidationResult): Promise<boolean> }
}

export const createOutboxRepository = (pool: Pool) => {
  const db = drizzle({ client: pool })
  return {
    async publishNext(publish: (event: typeof outboxEvents.$inferSelect) => Promise<void>) {
      return db.transaction(async tx => {
        const [event] = await tx.select().from(outboxEvents)
          .where(isNull(outboxEvents.publishedAt))
          .orderBy(outboxEvents.createdAt, outboxEvents.id).limit(1).for('update', { skipLocked: true })
        if (!event) return false
        await publish(event)
        await tx.update(outboxEvents).set({ publishedAt: new Date() }).where(eq(outboxEvents.id, event.id))
        return true
      })
    },
  }
}

export const createSummaryRepository = (pool: Pool) => {
  const db = drizzle({ client: pool })
  return {
    async findDocumentId(extractionEventId: string) {
      const [summary] = await db.select({ documentId: documentSummaries.documentId }).from(documentSummaries)
        .where(eq(documentSummaries.extractionEventId, extractionEventId))
      return summary?.documentId
    },
    async complete(documentId: string, details: SummaryEventDetails) {
      return db.transaction(async tx => {
        const completedAt = new Date()
        const [summary] = await tx.insert(documentSummaries).values({
          extractionEventId: details.extractionEventId,
          documentId,
          storageBucket: details.artifact.bucket,
          storageKey: details.artifact.key,
          completedAt,
        }).onConflictDoNothing({ target: documentSummaries.extractionEventId }).returning({ documentId: documentSummaries.documentId })
        if (!summary) {
          const [existing] = await tx.select({ documentId: documentSummaries.documentId }).from(documentSummaries)
            .where(eq(documentSummaries.extractionEventId, details.extractionEventId))
          return existing?.documentId === documentId
        }
        await tx.insert(outboxEvents).values({
          id: randomUUID(),
          documentId,
          routingKey: summarizedEvent,
          details,
          createdAt: completedAt,
        })
        return true
      })
    },
  }
}
