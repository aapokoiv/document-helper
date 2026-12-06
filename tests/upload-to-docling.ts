import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3'
import dotenv from 'dotenv'
import { Pool } from 'pg'
import { z } from 'zod'

const uploadResponse = z.object({
  documentId: z.uuid(),
  upload: z.object({
    method: z.literal('PUT'),
    url: z.url({ protocol: /^https?$/ }),
    headers: z.record(z.string(), z.string()),
  }),
})

const artifactResponse = z.object({ schema_name: z.literal('DoclingDocument') })
const defaultTimeoutSeconds = '360'

const request = async (step: string, url: string, options: RequestInit, showErrorBody = true) => {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(30_000) })
    .catch((error: Error) => { throw new Error(`${step}: ${error.message}`) })
  if (!response.ok) {
    const body = showErrorBody ? await response.text() : await response.body?.cancel()
    throw new Error(`${step}: HTTP ${response.status}${body ? ` — ${body}` : ''}`)
  }
  return response
}

const main = async () => {
  const { values } = parseArgs({
    options: {
      input: { type: 'string' },
      'timeout-seconds': { type: 'string', default: defaultTimeoutSeconds },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    console.log('Usage: npm run test:docling -- [--input <pdf>] [--timeout-seconds <seconds>]')
    console.log(`Defaults: tests/test.pdf and ${defaultTimeoutSeconds} seconds to wait for extraction.`)
    console.log('Run from the repo root with the Compose stack running and host-accessible settings in .env.')
    return
  }

  const timeoutMs = Number(values['timeout-seconds']) * 1000
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) {
    throw new Error('--timeout-seconds must be a positive duration representable in milliseconds')
  }
  const input = values.input ?? join(__dirname, 'test.pdf')
  const pdf = await readFile(input)

  dotenv.config({ quiet: true })
  const env = z.object({
    API_BASE_URL: z.url().optional(),
    API_PORT: z.string().default('3000'),
    DATABASE_URL: z.string().min(1),
    S3_PUBLIC_ENDPOINT: z.url().default('http://localhost:9000'),
    S3_REGION: z.string().default('eu-north-1'),
    S3_BUCKET: z.string().min(1),
    S3_ACCESS_KEY: z.string().min(1),
    S3_SECRET_KEY: z.string().min(1),
  }).parse(process.env)
  const api = (env.API_BASE_URL ?? `http://localhost:${env.API_PORT}`).replace(/\/+$/, '')
  const storage = new S3Client({
    endpoint: env.S3_PUBLIC_ENDPOINT,
    region: env.S3_REGION,
    credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
    forcePathStyle: true,
  })
  const db = new Pool({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 5000, query_timeout: 5000 })
  let status = 'unknown'

  try {
    const created = await request('Create upload', `${api}/documents/uploads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: basename(input), contentType: 'application/pdf', sizeBytes: pdf.length }),
    })
    const { documentId, upload } = uploadResponse.parse(await created.json())
    console.log(`Uploading ${input} as document ${documentId}`)
    const uploaded = await request('Upload PDF', upload.url, { method: upload.method, headers: upload.headers, body: pdf, redirect: 'error' }, false)
    await uploaded.body?.cancel()
    const completed = await request('Complete upload', `${api}/documents/${documentId}/complete-upload`, { method: 'POST' })
    await completed.body?.cancel()
    console.log('Upload confirmed. Waiting for Docling extraction…')

    const signal = AbortSignal.timeout(timeoutMs)
    const prefix = `documents/${documentId}/extractions/`
    try {
      while (!signal.aborted) {
        const { rows: [document] } = await db.query<{ status: string, validation_reason: string | null }>(
          'SELECT status, validation_reason FROM documents WHERE id = $1',
          [documentId],
        )
        if (!document) throw new Error(`Document ${documentId} not found in the configured database`)
        status = document.status
        if (status === 'rejected' || status === 'validation_failed') {
          throw new Error(`PDF validation ${status}: ${document.validation_reason ?? 'no reason reported'}`)
        }
        if (status === 'validated') {
          const listed = await storage.send(new ListObjectsV2Command({ Bucket: env.S3_BUCKET, Prefix: prefix }), { abortSignal: signal })
          const key = listed.Contents?.find(object => object.Key?.endsWith('/docling.json'))?.Key
          if (key) {
            const artifact = await storage.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }), { abortSignal: signal })
            if (!artifact.Body) throw new Error('Docling artifact has no body')
            artifactResponse.parse(JSON.parse(await artifact.Body.transformToString()))
            console.log(`Docling extraction passed: s3://${env.S3_BUCKET}/${key}`)
            return
          }
        }
        await sleep(1000, undefined, { signal })
      }
    } catch (error) {
      if (!signal.aborted) throw error
    }
    throw new Error(`Timed out waiting for Docling (last status: ${status}). Check: docker compose logs outbox-relay pdf-validator docling-worker`)
  } finally {
    storage.destroy()
    await db.end()
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
