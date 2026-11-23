import { HeadBucketCommand, HeadObjectCommand, PutObjectCommand, S3ServiceException } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { createS3Clients } from './utils/s3'
import type { Config } from './utils/config'

export const createStorage = (
  { internalS3, publicS3 }: ReturnType<typeof createS3Clients>,
  config: Pick<Config, 'S3_BUCKET' | 'UPLOAD_URL_EXPIRES_SECONDS'>,
) => ({
  async initialize() {
    // Signing is local, so explicitly check that storage and its bucket exist.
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
})

export type Storage = ReturnType<typeof createStorage>
