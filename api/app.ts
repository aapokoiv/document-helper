import { randomUUID } from 'node:crypto'
import express, { type ErrorRequestHandler } from 'express'
import { z } from 'zod'
import { isConcreteStorageEtag, type Storage } from './storage'
import type { DocumentRepository } from './db/schema.js'

import type { Config } from './utils/config'

interface Dependencies {
  documents: DocumentRepository
  storage: Pick<Storage, 'createUploadUrl' | 'getUploadMetadata'>
  config: Pick<Config, 'MAX_UPLOAD_SIZE_BYTES' | 'UPLOAD_URL_EXPIRES_SECONDS'>
}

export const createApp = ({ documents, storage, config }: Dependencies) => {
  const app = express()

  app.use(express.json())

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' })
  })

  const uploadRequest = z.object({
    filename: z.string().trim().min(1).max(255)
      // eslint-disable-next-line no-control-regex -- Filenames must reject control characters.
      .refine(name => !/[\\/\x00-\x1f\x7f]/.test(name), 'Must be a filename without path separators or control characters'),
    contentType: z.literal('application/pdf'),
    sizeBytes: z.number().int().positive().max(config.MAX_UPLOAD_SIZE_BYTES),
  }).strict()
  const documentIdParam = z.uuid()

  app.post('/documents/uploads', async (req, res) => {
    const result = uploadRequest.safeParse(req.body)
    if (!result.success) {
      res.status(400).json({ error: 'INVALID_UPLOAD_REQUEST', issues: result.error.issues })
      return
    }
    const input = result.data
    if (!input.filename.toLowerCase().endsWith('.pdf')) {
      res.status(400).json({ error: 'INVALID_FILE_EXTENSION' })
      return
    }

    const id = randomUUID()
    const storageKey = `documents/${id}/uploads`
    const expiresInSeconds = config.UPLOAD_URL_EXPIRES_SECONDS
    const uploadExpiresAt = new Date(Date.now() + expiresInSeconds * 1000)

    const url = await storage.createUploadUrl(input.contentType, storageKey)

    await documents.create({
      id,
      filename: input.filename,
      contentType: input.contentType,
      expectedSizeBytes: input.sizeBytes,
      storageKey,
      uploadExpiresAt,
    })

    res.status(201).json({
      documentId: id,
      upload: {
        method: 'PUT',
        url,
        headers: { 'Content-Type': input.contentType, 'If-None-Match': '*' },
        expiresInSeconds,
      },
    })
  })

  app.post('/documents/:id/complete-upload', async (req, res) => {
    const id = documentIdParam.safeParse(req.params.id)
    if (!id.success) {
      res.status(400).json({ error: 'INVALID_DOCUMENT_ID' })
      return
    }

    const document = await documents.findById(id.data)
    if (!document) {
      res.status(404).json({ error: 'DOCUMENT_NOT_FOUND' })
      return
    }

    if (document.status !== 'pending_upload') {
      res.json({ documentId: document.id, status: document.status })
      return
    }

    let object: Awaited<ReturnType<Storage['getUploadMetadata']>>
    try {
      object = await storage.getUploadMetadata(document.storageKey)
    } catch (error) {
      console.error('Could not inspect stored upload:', error)
      res.status(503).json({ error: 'STORAGE_UNAVAILABLE' })
      return
    }

    if (!object) {
      res.status(409).json({ error: 'UPLOAD_NOT_FOUND' })
      return
    }
    if (object.sizeBytes !== document.expectedSizeBytes || object.contentType !== document.contentType) {
      res.status(422).json({ error: 'UPLOAD_METADATA_MISMATCH' })
      return
    }
    if (!isConcreteStorageEtag(object.etag)) {
      res.status(503).json({ error: 'UPLOAD_IDENTITY_UNAVAILABLE' })
      return
    }

    const status = await documents.markUploaded(document.id, {
      uploadedAt: new Date(),
      actualSizeBytes: object.sizeBytes,
      storageEtag: object.etag,
    })
    if (!status) {
      res.status(404).json({ error: 'DOCUMENT_NOT_FOUND' })
      return
    }

    res.json({ documentId: document.id, status })
  })

  const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) {
      next(error)
      return
    }
    if (error instanceof SyntaxError && 'body' in error) {
      res.status(400).json({ error: 'INVALID_JSON' })
      return
    }
    console.error('Request failed:', error)
    res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' })
  }
  app.use(errorHandler)

  return app
}

export default createApp
