import createApp from './app'
import { readApiConfig } from './utils/config'
import pg from 'pg'
import { createDocumentRepository } from './db/repository'
import { createStorage } from './storage'
import { createS3Clients } from './utils/s3'

const config = readApiConfig()
const pool = new pg.Pool({ connectionString: config.DATABASE_URL })
const clients = createS3Clients(config)
const storage = createStorage(clients, config)

const start = async () => {
  await pool.query('SELECT 1')
  await storage.initialize()

  const documents = createDocumentRepository(pool)
  const app = createApp({ documents, storage, config })
  const server = app.listen(config.API_PORT, () => {
    console.log(`server running on port ${config.API_PORT}`)
  })
  server.on('error', failStartup)

  const shutdown = () => {
    server.close(() => {
      void closeResources().catch(error => {
        console.error('Shutdown failed:', error)
        process.exitCode = 1
      })
    })
  }
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
}

const closeResources = async () => {
  clients.internalS3.destroy()
  clients.publicS3.destroy()
  await pool.end()
}

const failStartup = async (error: unknown) => {
  console.error('Startup failed:', error)
  process.exitCode = 1
  try {
    await closeResources()
  } catch (cleanupError) {
    console.error('Startup cleanup failed:', cleanupError)
  }
}

void start().catch(failStartup)
