import { z } from 'zod'

export const uploadedEvent = 'document.uploaded.v1'
export const validatedEvent = 'document.validated.v1'
export const extractedEvent = 'document.extracted.v1'
export const summarizedEvent = 'document.summarized.v1'
export type DocumentEventType = typeof uploadedEvent | typeof validatedEvent | typeof extractedEvent | typeof summarizedEvent

export const documentEvent = z.object({
  eventId: z.uuid(),
  documentId: z.uuid(),
  occurredAt: z.iso.datetime(),
}).strict()

const artifact = z.object({
  bucket: z.string().min(1),
  key: z.string().min(1),
}).strict()

export const documentExtractedEvent = documentEvent.extend({ artifact })

export const documentSummarizedEvent = documentEvent.extend({
  extractionEventId: z.uuid(),
  artifact,
})

export type SummaryEventDetails = Pick<z.infer<typeof documentSummarizedEvent>, 'extractionEventId' | 'artifact'>
