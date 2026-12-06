import { setTimeout as delay } from 'node:timers/promises'
import type { ConfirmChannel } from 'amqplib'
import pg from 'pg'
import { createOutboxRepository } from '../db/repository'
import type { outboxEvents } from '../db/schema'
import { documentSummarizedEvent, summarizedEvent } from '../messaging/events'
import { declareDocumentTopology, documentsExchange, runBrokerProcess } from '../messaging/rabbitmq'
import { readRelayConfig } from '../utils/config'

const publish = async (channel: ConfirmChannel, event: typeof outboxEvents.$inferSelect) => {
  const envelope = { eventId: event.id, documentId: event.documentId, occurredAt: event.createdAt.toISOString() }
  const payload = event.routingKey === summarizedEvent
    ? documentSummarizedEvent.parse({ ...event.details, ...envelope })
    : envelope
  let returned = false
  const onReturn = (message: { properties: { messageId?: string } }) => {
    if (message.properties.messageId === event.id) returned = true
  }
  channel.on('return', onReturn)
  const deadline = AbortSignal.timeout(5000)
  let onTimeout: (() => void) | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      onTimeout = () => reject(new Error(`Timed out confirming event ${event.id}`))
      deadline.addEventListener('abort', onTimeout, { once: true })
      channel.publish(documentsExchange, event.routingKey, Buffer.from(JSON.stringify(payload)), {
        messageId: event.id,
        correlationId: event.details?.extractionEventId,
        contentType: 'application/json',
        persistent: true,
        mandatory: true,
      }, error => {
        if (error) reject(error)
        else if (returned) reject(new Error(`Event ${event.id} was not routed`))
        else resolve()
      })
    })
  } finally {
    channel.off('return', onReturn)
    if (onTimeout) deadline.removeEventListener('abort', onTimeout)
  }
}

const main = async () => {
  const config = readRelayConfig()
  const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000, statement_timeout: 5000 })
  try {
    const outbox = createOutboxRepository(pool)
    await runBrokerProcess(config, async ({ connection, signal, watch, fail }) => {
      pool.on('error', fail)
      const channel = await connection.createConfirmChannel()
      watch(channel)
      await declareDocumentTopology(channel)
      while (!signal.aborted) {
        if (!await outbox.publishNext(event => publish(channel, event))) {
          await delay(500, undefined, { signal }).catch(error => {
            if (!signal.aborted) throw error
          })
        }
      }
    })
  } finally {
    await pool.end()
  }
}

void main().catch(error => {
  console.error('Outbox relay stopped:', error)
  process.exitCode = 1
})
