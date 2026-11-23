import assert from 'node:assert/strict'
import { test } from 'node:test'
import { S3Client } from '@aws-sdk/client-s3'
import { createStorage } from '../api/storage'

test('createUploadUrl signs the upload path, expiry, and content type', async t => {
  const publicS3 = new S3Client({
    endpoint: 'https://storage.example.com',
    region: 'us-east-1',
    credentials: {
      accessKeyId: 'test-access-key',
      secretAccessKey: 'test-secret-key',
    },
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
  })
  t.after(() => publicS3.destroy())

  const storage = createStorage({ internalS3: publicS3, publicS3 }, {
    S3_BUCKET: 'documents',
    UPLOAD_URL_EXPIRES_SECONDS: 300,
  })

  const url = new URL(await storage.createUploadUrl('application/pdf', 'uploads/my document.pdf'))

  assert.equal(url.origin, 'https://storage.example.com')
  assert.equal(url.pathname, '/documents/uploads/my%20document.pdf')
  assert.equal(url.searchParams.get('X-Amz-Expires'), '300')
  assert.ok(url.searchParams.get('X-Amz-SignedHeaders')?.split(';').includes('content-type'))
  assert.match(url.searchParams.get('X-Amz-Signature') ?? '', /^[a-f0-9]{64}$/)
})
