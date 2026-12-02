import { GetObjectCommand, HeadBucketCommand, HeadObjectCommand, PutObjectCommand, S3ServiceException } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { createS3Clients } from './utils/s3'
import type { Config } from './utils/config'

export const isConcreteStorageEtag = (etag: string | null): etag is string =>
  etag !== null && /^"[\x21\x23-\x7e]+"$/.test(etag)

export class UploadIdentityMismatch extends Error {}

export const createStorage = (
  { internalS3, publicS3 }: ReturnType<typeof createS3Clients>,
  config: Pick<Config, 'S3_BUCKET' | 'UPLOAD_URL_EXPIRES_SECONDS'>,
) => ({
  async initialize() {
    await internalS3.send(new HeadBucketCommand({ Bucket: config.S3_BUCKET }))
  },
  async createUploadUrl(contentType: string, key: string) {
    return getSignedUrl(
      publicS3,
      new PutObjectCommand({
        Bucket: config.S3_BUCKET,
        Key: key,
        ContentType: contentType,
        IfNoneMatch: '*',
      }),
      {
        expiresIn: config.UPLOAD_URL_EXPIRES_SECONDS,
        signableHeaders: new Set(['content-type', 'if-none-match']),
      },
    )
  },
  async getUploadMetadata(key: string) {
    try {
      const object = await internalS3.send(new HeadObjectCommand({
        Bucket: config.S3_BUCKET,
        Key: key,
      }))
      return {
        sizeBytes: object.ContentLength,
        contentType: object.ContentType,
        etag: object.ETag ?? null,
      }
    } catch (error) {
      if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404 && error.name !== 'NoSuchBucket') {
        return null
      }
      throw error
    }
  },
  async openUpload(key: string, etag: string, abortSignal: AbortSignal) {
    if (!isConcreteStorageEtag(etag)) throw new Error('A concrete upload ETag is required')
    const object = await internalS3.send(new GetObjectCommand({
      Bucket: config.S3_BUCKET,
      Key: key,
      IfMatch: etag,
    }), { abortSignal }).catch(error => {
      if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 412) {
        throw new UploadIdentityMismatch('The stored upload no longer matches its recorded ETag')
      }
      throw error
    })
    if (!object.Body) throw new Error('Storage returned no upload body')
    return object.Body.transformToWebStream()
  },
})

export type Storage = ReturnType<typeof createStorage>
