import 'dotenv/config'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import logger from './lib/logger'
import webhookRoutes from './routes/webhook'
import healthRoutes from './routes/health'
import transcribeRoutes from './routes/transcribe'
import { startWorker } from './workers/transcription.worker'

const app = Fastify({ logger: false })

// Multipart support for direct audio uploads (no WhatsApp required)
app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024 } }) // 25 MB max

// Store raw body for signature verification
app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
  ;(req as any).rawBody = body
  try {
    done(null, JSON.parse(body.toString()))
  } catch (err: any) {
    done(err, undefined)
  }
})

app.register(webhookRoutes)
app.register(healthRoutes)
app.register(transcribeRoutes)

async function start() {
  try {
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
