import { PutObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { internalS3, publicS3 } from "../infra/rustfs/main"
import { randomUUID } from "node:crypto"
import config from './utils/config'

const bucket = config.S3_BUCKET!

export const createUploadUrl = async (type: string) => {
  const key = `uploads/${randomUUID()}`

  const url = await getSignedUrl(
    publicS3,
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      ContentType: type,
    }),
    { expiresIn: config.UPLOAD_URL_EXPIRES_SECONDS }
  )
}

export const verifyUpload = async (key: string) => {
  return internalS3.send(
    new HeadObjectCommand({
      Bucket: bucket,
      Key: key,
    })
  )
}
