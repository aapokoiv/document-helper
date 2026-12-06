import { z } from 'zod'
import dotenv from 'dotenv'

const databaseSchema = z.object({
  DATABASE_URL: z.string().min(1),
})

const internalStorageSchema = z.object({
  S3_INTERNAL_ENDPOINT: z.url({ protocol: /^https?$/ }),
  S3_BUCKET: z.string().min(1),
  S3_REGION: z.string().min(1),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
})

const uploadSchema = internalStorageSchema.extend({
  MAX_UPLOAD_SIZE_BYTES: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).default(100 * 1024 * 1024),
  UPLOAD_URL_EXPIRES_SECONDS: z.coerce.number().int().min(1).max(60000).default(300),
  S3_PUBLIC_ENDPOINT: z.url({ protocol: /^https?$/ }),
})

const rabbitmqSchema = z.object({
  RABBITMQ_URL: z.url({ protocol: /^amqps?$/, hostname: /.+/ }),
  RABBITMQ_USER: z.string().min(1).optional(),
  RABBITMQ_PASSWORD: z.string().min(1).optional(),
})

const apiSchema = databaseSchema.extend({
  ...uploadSchema.shape,
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
})
const relaySchema = databaseSchema.extend(rabbitmqSchema.shape)
const validatorSchema = relaySchema.extend(uploadSchema.shape)
const summarySchema = relaySchema.extend({
  ...internalStorageSchema.shape,
  SUMMARY_MOCK_DELAY_MS: z.coerce.number().int().min(0).max(60000).default(1500),
})

export type Config = z.infer<typeof apiSchema>
export type RabbitmqConfig = z.infer<typeof rabbitmqSchema>

dotenv.config()

const readConfig = <T>(schema: z.ZodType<T>): T => {
  const result = schema.safeParse(process.env)
  if (!result.success) {
    console.error('Environment validation failed:')
    console.error(JSON.stringify(z.treeifyError(result.error), null, 2))
    process.exit(1)
  }
  return result.data
}

export const readDatabaseConfig = () => readConfig(databaseSchema)
export const readApiConfig = () => readConfig(apiSchema)
export const readRelayConfig = () => readConfig(relaySchema)
export const readValidatorConfig = () => readConfig(validatorSchema)
export const readSummaryConfig = () => readConfig(summarySchema)
