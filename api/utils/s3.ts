import { S3Client } from '@aws-sdk/client-s3'
import type { Config } from './config'

type S3Config = Pick<Config, 'S3_REGION' | 'S3_ACCESS_KEY' | 'S3_SECRET_KEY' | 'S3_INTERNAL_ENDPOINT' | 'S3_PUBLIC_ENDPOINT'>

export const createS3Clients = (config: S3Config) => {
  const common = {
    region: config.S3_REGION,
    credentials: {
      accessKeyId: config.S3_ACCESS_KEY,
      secretAccessKey: config.S3_SECRET_KEY,
    },
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED' as const,
  }

  return {
    internalS3: new S3Client({ ...common, endpoint: config.S3_INTERNAL_ENDPOINT }),
    publicS3: new S3Client({ ...common, endpoint: config.S3_PUBLIC_ENDPOINT }),
  }
}
