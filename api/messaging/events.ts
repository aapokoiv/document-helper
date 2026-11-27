import { z } from 'zod'

export const uploadedEvent = 'document.uploaded.v1'
export const validatedEvent = 'document.validated.v1'
export type DocumentEventType = typeof uploadedEvent | typeof validatedEvent

export const documentEvent = z.object({
  eventId: z.uuid(),
  documentId: z.uuid(),
  occurredAt: z.iso.datetime(),
}).strict()
