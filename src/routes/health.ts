import { FastifyInstance } from 'fastify'
import prisma from '../db/client'
import { transcriptionQueue } from '../lib/queue'

export default async function healthRoutes(app: FastifyInstance) {
  app.get('/health', async (_req, reply) => {
    let dbStatus = 'ok'
    let queueStatus = 'ok'

    try {
      await prisma.$queryRaw`SELECT 1`
    } catch {
      dbStatus = 'error'
    }

    try {
      await transcriptionQueue.getJobCounts()
    } catch {
      queueStatus = 'error'
    }

    const status = dbStatus === 'ok' && queueStatus === 'ok' ? 'ok' : 'degraded'
    return reply.status(status === 'ok' ? 200 : 503).send({ status, db: dbStatus, queue: queueStatus })
  })
}
