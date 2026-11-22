import { drizzle } from 'drizzle-orm/node-postgres'
import type { Pool } from 'pg'
import { documents, type DocumentRepository } from './schema.js'

export const createDocumentRepository = (pool: Pool): DocumentRepository => {
  const db = drizzle({ client: pool })
  return {
    async create(document) {
      await db.insert(documents).values(document)
    },
  }
}
