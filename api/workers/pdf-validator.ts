import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import type { Channel, ConsumeMessage } from 'amqplib'
import pg from 'pg'
import { createDocumentRepository } from '../db/repository'
import type { ValidationResult } from '../db/schema'
import { documentEvent } from '../messaging/events'
import { declareValidationTopology, runBrokerProcess, validationQueue } from '../messaging/rabbitmq'
import { createStorage, type Storage } from '../storage'
import { readValidatorConfig } from '../utils/config'
import { createS3Clients } from '../utils/s3'
import { checkPdf } from './pdf-check'

const readEvent = (message: ConsumeMessage) => {
  try {
    return documentEvent.parse(JSON.parse(message.content.toString('utf8')))
  } catch {
    return undefined
  }
}

const handleDelivery = async (
  channel: Channel,
  message: ConsumeMessage,
  documents: ReturnType<typeof createDocumentRepository>,
  storage: Storage,
  maxUploadBytes: number,
  signal: AbortSignal,
) => {
  const event = readEvent(message)
  const document = event && await documents.findById(event.documentId)
  if (!document || document.status === 'pending_upload') {
    channel.reject(message, false)
    return
  }
  if (document.status === 'validation_failed') {
    channel.reject(message, false)
    return
  }
  if (document.status !== 'uploaded') {
    channel.ack(message)
    return
  }

  let result: ValidationResult = { status: 'validation_failed', reason: 'VALIDATION_RETRIES_EXHAUSTED' }
  for (const wait of [0, 1000, 3000]) {
    signal.throwIfAborted()
    if (wait) await delay(wait, undefined, { signal })
    try {
      result = await checkPdf(storage, document, maxUploadBytes, signal)
      break
    } catch (error) {
      if (signal.aborted) throw error
      console.error(`PDF validation attempt failed for ${document.id}:`, error)
    }
  }

  const updated = await documents.finishValidation(document.id, result)
  const status = updated ? result.status : (await documents.findById(document.id))?.status
  if (status === 'validation_failed') channel.reject(message, false)
  else channel.ack(message)
}

const main = async () => {
  const config = readValidatorConfig()
  const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000, statement_timeout: 5000 })
  const clients = createS3Clients(config)
  try {
    const documents = createDocumentRepository(pool)
    const storage = createStorage(clients, config)
    await runBrokerProcess(config, async ({ connection, signal, watch, fail }) => {
      pool.on('error', fail)
      const channel = await connection.createChannel()
      watch(channel)
      await declareValidationTopology(channel)
      await channel.prefetch(1)
      let pending: Promise<void> | undefined
      await channel.consume(validationQueue, message => {
        if (!message) fail(new Error('Validation consumer cancelled by RabbitMQ'))
        else if (!signal.aborted) pending = handleDelivery(channel, message, documents, storage, config.MAX_UPLOAD_SIZE_BYTES, signal).catch(fail)
      }, { noAck: false })
      if (!signal.aborted) await once(signal, 'abort')
      await pending
    })
  } finally {
    clients.internalS3.destroy()
    clients.publicS3.destroy()
    await pool.end()
  }
}

void main().catch(error => {
  console.error('PDF validation worker stopped:', error)
  process.exitCode = 1
})
