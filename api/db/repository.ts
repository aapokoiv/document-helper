import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { Pool } from 'pg'
import { documents, type DocumentRepository } from './schema.js'

export const createDocumentRepository = (pool: Pool): DocumentRepository => {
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
      const [updated] = await db.update(documents)
        .set({ ...upload, status: 'uploaded' })
        .where(and(eq(documents.id, id), eq(documents.status, 'pending_upload')))
        .returning({ id: documents.id })
      return updated !== undefined
    },
  }
}
