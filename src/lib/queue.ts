import { Queue } from 'bullmq'
import IORedis from 'ioredis'

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379'

// Shared Redis client for app use (idempotency, job state)
export const redisConnection = new IORedis(redisUrl, {
  maxRetriesPerRequest: null,
})

// BullMQ uses its own bundled ioredis — pass options, not an instance
const bullmqConnection = { url: redisUrl, maxRetriesPerRequest: null as null }

export const transcriptionQueue = new Queue('transcription', {
  connection: bullmqConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: 100,
    removeOnFail: 200,
  },
})
