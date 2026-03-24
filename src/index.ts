import Fastify from 'fastify'
import logger from './lib/logger'
import webhookRoutes from './routes/webhook'
import healthRoutes from './routes/health'
import { startWorker } from './workers/transcription.worker'
import prisma from './db/client'

const app = Fastify({
  logger: false, // using pino directly
})

// Store raw body for signature verification
app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
  ;(req as any).rawBody = body
  try {
    done(null, JSON.parse(body.toString()))
  } catch (err: any) {
    done(err, undefined)
  }
})

// Register routes
app.register(webhookRoutes)
app.register(healthRoutes)

async function start() {
  try {
    await prisma.$connect()
    logger.info('database connected')

    startWorker()

    const port = parseInt(process.env.PORT || '3000')
    await app.listen({ port, host: '0.0.0.0' })
    logger.info({ port }, 'server started')
  } catch (err) {
    logger.error(err, 'failed to start server')
    process.exit(1)
  }
}

start()
