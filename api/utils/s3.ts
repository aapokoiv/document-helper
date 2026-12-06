import { S3Client } from '@aws-sdk/client-s3'
import type { Config } from './config'

type S3Credentials = Pick<Config, 'S3_REGION' | 'S3_ACCESS_KEY' | 'S3_SECRET_KEY'>
type S3Config = S3Credentials & Pick<Config, 'S3_INTERNAL_ENDPOINT' | 'S3_PUBLIC_ENDPOINT'>

export const createS3Client = (config: S3Credentials, endpoint: string) => new S3Client({
  region: config.S3_REGION,
  credentials: {
    accessKeyId: config.S3_ACCESS_KEY,
    secretAccessKey: config.S3_SECRET_KEY,
  },
  forcePathStyle: true,
  requestChecksumCalculation: 'WHEN_REQUIRED',
  endpoint,
})

export const createS3Clients = (config: S3Config) => ({
  internalS3: createS3Client(config, config.S3_INTERNAL_ENDPOINT),
  publicS3: createS3Client(config, config.S3_PUBLIC_ENDPOINT),
})
