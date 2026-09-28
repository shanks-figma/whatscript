import 'dotenv/config'
import path from 'path'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import staticPlugin from '@fastify/static'
import logger from './lib/logger'
import webhookRoutes from './routes/webhook'
import healthRoutes from './routes/health'
import transcribeRoutes from './routes/transcribe'
import sessionsRoutes from './routes/sessions'

const app = Fastify({ logger: false })

// Multipart support for direct audio uploads (no WhatsApp required)
app.register(multipart, { limits: { fileSize: Infinity } })

// Serve the React frontend — wildcard:false so API routes take priority
const frontendDist = path.join(__dirname, '..', 'frontend', 'dist')
app.register(staticPlugin, { root: frontendDist, prefix: '/', wildcard: false })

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
app.register(sessionsRoutes)

// SPA fallback — serve index.html for any unmatched route
app.setNotFoundHandler(async (_req, reply) => {
  return reply.sendFile('index.html')
})

async function start() {
  try {
    const port = parseInt(process.env.PORT || '3000')
    await app.listen({ port, host: '0.0.0.0' })
    logger.info({ port }, 'server started')
  } catch (err) {
    logger.error(err, 'failed to start server')
    process.exit(1)
  }
}

start()
