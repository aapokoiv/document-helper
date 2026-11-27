import { defineConfig } from 'drizzle-kit'
import { readDatabaseConfig } from './api/utils/config'

const config = readDatabaseConfig()

export default defineConfig({
  dialect: 'postgresql',
  schema: './api/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: config.DATABASE_URL,
  },
})
