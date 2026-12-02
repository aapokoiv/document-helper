import { execFile } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import type { Document, ValidationResult } from '../db/schema'
import { isConcreteStorageEtag, UploadIdentityMismatch, type Storage } from '../storage'

const exec = promisify(execFile)
class UploadSizeMismatch extends Error {}

export const checkPdf = async (
  storage: Pick<Storage, 'openUpload'>,
  document: Document,
  maxUploadBytes: number,
  stopSignal: AbortSignal,
): Promise<ValidationResult> => {
  const expectedBytes = document.actualSizeBytes
  if (expectedBytes === null || expectedBytes <= 0 || expectedBytes > maxUploadBytes) {
    return { status: 'rejected', reason: 'INVALID_UPLOAD_SIZE' }
  }
  const etag = document.storageEtag
  if (!isConcreteStorageEtag(etag)) {
    return { status: 'validation_failed', reason: 'UPLOAD_IDENTITY_UNAVAILABLE' }
  }

  const dir = await mkdtemp(join(tmpdir(), 'document-validation-'))
  const path = join(dir, 'upload.pdf')
  try {
    const signal = AbortSignal.any([stopSignal, AbortSignal.timeout(30_000)])
    const upload = await storage.openUpload(document.storageKey, etag, signal)
    await pipeline(upload, async function* (chunks: AsyncIterable<Uint8Array>) {
      let bytes = 0
      for await (const chunk of chunks) {
        bytes += chunk.byteLength
        if (bytes > expectedBytes) throw new UploadSizeMismatch()
        yield chunk
      }
      if (bytes !== expectedBytes) throw new UploadSizeMismatch()
    }, createWriteStream(path), { signal })

    try {
      await exec('qpdf', ['--check', path], { signal: stopSignal, timeout: 15_000, maxBuffer: 256 * 1024, killSignal: 'SIGKILL' })
    } catch (error) {
      if (error instanceof Error && 'code' in error && (error.code === 2 || error.code === 3)) {
        return { status: 'rejected', reason: 'PDF_CHECK_FAILED' }
      }
      throw error
    }
    return { status: 'validated' }
  } catch (error) {
    if (error instanceof UploadSizeMismatch) return { status: 'rejected', reason: 'UPLOAD_SIZE_MISMATCH' }
    if (error instanceof UploadIdentityMismatch) return { status: 'rejected', reason: 'UPLOAD_IDENTITY_MISMATCH' }
    throw error
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
