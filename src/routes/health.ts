import { FastifyInstance } from 'fastify'
import { redisConnection } from '../lib/queue'

export default async function healthRoutes(app: FastifyInstance) {
  app.get('/health', async (_req, reply) => {
    let redisStatus = 'ok'

    try {
      await redisConnection.ping()
    } catch {
      redisStatus = 'error'
    }

    const status = redisStatus === 'ok' ? 'ok' : 'degraded'
    return reply.status(status === 'ok' ? 200 : 503).send({ status, redis: redisStatus })
  })
}
