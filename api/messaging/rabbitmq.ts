import type { EventEmitter } from 'node:events'
import { connect, type Channel, type ChannelModel } from 'amqplib'
import type { RabbitmqConfig } from '../utils/config'
import { extractedEvent, summarizedEvent, uploadedEvent, validatedEvent, type DocumentEventType } from './events'

export const documentsExchange = 'documents'
export const validationQueue = 'documents.pdf-validation'
export const extractionQueue = 'documents.pdf-extraction'
export const postExtractionQueue = 'documents.post-extraction'
export const summaryCompletedQueue = 'documents.summary-completed'

const declareDocumentQueue = async (channel: Channel, queue: string, event: DocumentEventType) => {
  const deadLetterQueue = `${queue}.dead`
  await channel.assertQueue(deadLetterQueue, { durable: true })
  await channel.assertQueue(queue, {
    durable: true,
    arguments: {
      'x-queue-type': 'quorum',
      'x-dead-letter-exchange': '',
      'x-dead-letter-routing-key': deadLetterQueue,
      'x-dead-letter-strategy': 'at-least-once',
      'x-overflow': 'reject-publish',
    },
  })
  await channel.bindQueue(queue, documentsExchange, event)
}

export const declareValidationTopology = async (channel: Channel) => {
  await channel.assertExchange(documentsExchange, 'topic', { durable: true })
  await declareDocumentQueue(channel, validationQueue, uploadedEvent)
}

export const declareDocumentTopology = async (channel: Channel) => {
  await declareValidationTopology(channel)
  await declareDocumentQueue(channel, extractionQueue, validatedEvent)
  await declareDocumentQueue(channel, postExtractionQueue, extractedEvent)
  await declareDocumentQueue(channel, summaryCompletedQueue, summarizedEvent)
}

export const runBrokerProcess = async (config: RabbitmqConfig, run: (session: {
  connection: ChannelModel
  signal: AbortSignal
  watch: (emitter: EventEmitter) => void
  fail: (error: unknown) => void
}) => Promise<void>) => {
  const url = new URL(config.RABBITMQ_URL)
  if (config.RABBITMQ_USER) url.username = encodeURIComponent(config.RABBITMQ_USER)
  if (config.RABBITMQ_PASSWORD) url.password = encodeURIComponent(config.RABBITMQ_PASSWORD)
  if (!url.searchParams.has('heartbeat')) url.searchParams.set('heartbeat', '10')

  const controller = new AbortController()
  const stop = () => controller.abort()
  const fail = (error: unknown) => {
    if (controller.signal.aborted) return
    console.error('RabbitMQ process failed:', error)
    process.exitCode = 1
    stop()
  }
  const watch = (emitter: EventEmitter) => {
    emitter.on('error', fail)
    emitter.once('close', () => fail(new Error('RabbitMQ connection or channel closed')))
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  let connection: ChannelModel | undefined
  try {
    connection = await connect(url.toString(), { timeout: 5000 })
    watch(connection)
    if (!controller.signal.aborted) await run({ connection, signal: controller.signal, watch, fail })
  } finally {
    stop()
    await connection?.close().catch(() => {})
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
  }
}
