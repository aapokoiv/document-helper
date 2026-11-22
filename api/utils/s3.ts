import { S3Client } from '@aws-sdk/client-s3'
import type { Config } from './config'

export const createS3Clients = (config: Config) => {
  const common = {
    region: config.S3_REGION,
    credentials: {
      accessKeyId: config.S3_ACCESS_KEY,
      secretAccessKey: config.S3_SECRET_KEY,
    },
    forcePathStyle: true,
    // The upload body is supplied later by the caller, not by the signer.
    requestChecksumCalculation: 'WHEN_REQUIRED' as const,
  }

  return {
    internalS3: new S3Client({ ...common, endpoint: config.S3_INTERNAL_ENDPOINT }),
    publicS3: new S3Client({ ...common, endpoint: config.S3_PUBLIC_ENDPOINT }),
  }
}
