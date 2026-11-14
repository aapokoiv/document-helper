import { S3Client } from "@aws-sdk/client-s3"
import config from '../../api/utils/config'

const credentials = {
  accessKeyId: config.S3_ACCESS_KEY!,
  secretAccessKey: config.S3_SECRET_KEY!,
}

const common = {
  region: config.S3_REGION ?? "us-east-1",
  credentials,
  forcePathStyle: true,
}

export const internalS3 = new S3Client({
  ...common,
  endpoint: config.S3_INTERNAL_ENDPOINT!,
})

export const publicS3 = new S3Client({
  ...common,
  endpoint: config.S3_PUBLIC_ENDPOINT!,
})
