import { FastifyInstance } from 'fastify'
import { transcriptionQueue, redisConnection } from '../lib/queue'

export default async function healthRoutes(app: FastifyInstance) {
  app.get('/health', async (_req, reply) => {
    let redisStatus = 'ok'
    let queueStatus = 'ok'

    try {
      await redisConnection.ping()
    } catch {
      redisStatus = 'error'
    }

    try {
      await transcriptionQueue.getJobCounts()
    } catch {
      queueStatus = 'error'
    }

    const status = redisStatus === 'ok' && queueStatus === 'ok' ? 'ok' : 'degraded'
    return reply.status(status === 'ok' ? 200 : 503).send({ status, redis: redisStatus, queue: queueStatus })
  })
}
