import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { GetObjectCommand, PutObjectCommand, S3ServiceException, type S3Client } from '@aws-sdk/client-s3'
import type { Channel, ConsumeMessage } from 'amqplib'
import pg from 'pg'
import { createDocumentRepository, createSummaryRepository } from '../db/repository'
import { documentExtractedEvent, extractedEvent, type SummaryEventDetails } from '../messaging/events'
import { postExtractionQueue, runBrokerProcess } from '../messaging/rabbitmq'
import { readSummaryConfig } from '../utils/config'
import { createS3Client } from '../utils/s3'

type SummaryConfig = ReturnType<typeof readSummaryConfig>
type Dependencies = {
  config: SummaryConfig
  storage: S3Client
  documents: ReturnType<typeof createDocumentRepository>
  summaries: ReturnType<typeof createSummaryRepository>
}

class InvalidSummaryJob extends Error {}

const readEvent = (message: ConsumeMessage, bucket: string) => {
  if (message.fields.routingKey !== extractedEvent) return undefined
  try {
    const event = documentExtractedEvent.parse(JSON.parse(message.content.toString('utf8')))
    const key = `documents/${event.documentId}/extractions/${event.eventId}/docling.json`
    if (event.artifact.bucket === bucket && event.artifact.key === key) return event
  } catch {
    return undefined
  }
}

const mockSummary = async (storage: S3Client, artifact: SummaryEventDetails['artifact'], delayMs: number, signal: AbortSignal) => {
  const readSignal = AbortSignal.any([signal, AbortSignal.timeout(30000)])
  const object = await storage.send(new GetObjectCommand({ Bucket: artifact.bucket, Key: artifact.key }), { abortSignal: readSignal })
    .catch(error => {
      if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404 && error.name !== 'NoSuchBucket') {
        throw new InvalidSummaryJob('Docling artifact is missing')
      }
      throw error
    })
  if (!object.Body) throw new InvalidSummaryJob('Docling artifact has no body')
  await object.Body.transformToWebStream().pipeTo(new WritableStream(), { signal: readSignal })
  await delay(delayMs, undefined, { signal })
  return { mock: true, summary: 'This is a mock summary.' }
}

const processSummary = async (event: NonNullable<ReturnType<typeof readEvent>>, deps: Dependencies, signal: AbortSignal) => {
  const { eventId, documentId } = event
  const existingDocumentId = await deps.summaries.findDocumentId(eventId)
  if (existingDocumentId === documentId) return
  if (existingDocumentId) throw new InvalidSummaryJob('Extraction event already belongs to a different document')
  const document = await deps.documents.findById(documentId)
  if (document?.status !== 'validated') throw new InvalidSummaryJob('No validated document found')

  const result = await mockSummary(deps.storage, event.artifact, deps.config.SUMMARY_MOCK_DELAY_MS, signal)
  const artifact = { bucket: deps.config.S3_BUCKET, key: `documents/${documentId}/summaries/${eventId}/summary.json` }
  await deps.storage.send(new PutObjectCommand({
    Bucket: artifact.bucket,
    Key: artifact.key,
    Body: JSON.stringify(result),
    ContentType: 'application/json',
    IfNoneMatch: '*',
  }), { abortSignal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) }).catch(error => {
    if (!(error instanceof S3ServiceException && error.$metadata.httpStatusCode === 412)) throw error
  })
  signal.throwIfAborted()
  if (!await deps.summaries.complete(documentId, { extractionEventId: eventId, artifact })) {
    throw new InvalidSummaryJob('Extraction event already belongs to a different document')
  }
}

const handleDelivery = async (channel: Channel, message: ConsumeMessage, deps: Dependencies, signal: AbortSignal) => {
  const event = readEvent(message, deps.config.S3_BUCKET)
  if (!event) {
    console.warn('Dead-lettering malformed extraction event for summarization')
    channel.reject(message, false)
    return
  }

  for (const wait of [0, 1000, 3000]) {
    if (wait) await delay(wait, undefined, { signal })
    signal.throwIfAborted()
    try {
      await processSummary(event, deps, signal)
    } catch (error) {
      if (signal.aborted) throw error
      console.error(`Summary attempt failed for ${event.documentId} (extraction ${event.eventId}):`, error)
      if (error instanceof InvalidSummaryJob) break
      continue
    }
    signal.throwIfAborted()
    channel.ack(message)
    return
  }
  channel.reject(message, false)
}

const main = async () => {
  const config = readSummaryConfig()
  const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000, statement_timeout: 5000 })
  const storage = createS3Client(config, config.S3_INTERNAL_ENDPOINT)
  const deps = { config, storage, documents: createDocumentRepository(pool), summaries: createSummaryRepository(pool) }
  try {
    await runBrokerProcess(config, async ({ connection, signal, watch, fail }) => {
      pool.on('error', fail)
      const channel = await connection.createChannel()
      watch(channel)
      await channel.checkQueue(postExtractionQueue)
      await channel.prefetch(1)
      let pending: Promise<void> | undefined
      await channel.consume(postExtractionQueue, message => {
        if (!message) fail(new Error('Summary consumer cancelled by RabbitMQ'))
        else if (!signal.aborted) pending = handleDelivery(channel, message, deps, signal).catch(fail)
      }, { noAck: false })
      if (!signal.aborted) await once(signal, 'abort')
      await pending
    })
  } finally {
    storage.destroy()
    await pool.end()
  }
}

void main().catch(error => {
  console.error('Summary worker stopped:', error)
  process.exitCode = 1
})
