import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import crypto from 'crypto'
import { redisConnection } from '../lib/queue'
import logger from '../lib/logger'
import { sendTextMessage } from '../services/whatsapp'
import { processSummaryRequest, processTranscription } from '../workers/transcription.worker'

const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN!
const APP_SECRET = process.env.WHATSAPP_APP_SECRET!

const UNSUPPORTED_MSG = 'Please send a WhatsApp voice note or audio file for transcription.'

function verifySignature(rawBody: Buffer, signature: string): boolean {
  if (!APP_SECRET) return true
  const expected = `sha256=${crypto.createHmac('sha256', APP_SECRET).update(rawBody).digest('hex')}`
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
}

export default async function webhookRoutes(app: FastifyInstance) {
  // Meta webhook verification handshake
  app.get('/webhooks/whatsapp', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as Record<string, string>
    if (query['hub.mode'] === 'subscribe' && query['hub.verify_token'] === VERIFY_TOKEN) {
      logger.info('webhook verified')
      return reply.send(query['hub.challenge'])
    }
    return reply.status(403).send('Forbidden')
  })

  // Inbound webhook events
  app.post(
    '/webhooks/whatsapp',
    { config: { rawBody: true } as any },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const signature = req.headers['x-hub-signature-256'] as string
      if (signature && (req as any).rawBody) {
        if (!verifySignature((req as any).rawBody, signature)) {
          logger.warn('invalid webhook signature')
          return reply.status(401).send('Unauthorized')
        }
      }

      // Acknowledge immediately
      reply.status(200).send('OK')

      const body = req.body as any
      logger.info({ body: JSON.stringify(body) }, 'webhook received')

      try {
        const value = body?.entry?.[0]?.changes?.[0]?.value

        // Ignore status updates
        if (value?.statuses) return

        const messages = value?.messages
        if (!messages?.length) return

        const msg = messages[0]
        const waMessageId: string = msg.id
        const phoneNumber: string = msg.from
        const messageType: string = msg.type

        logger.info({ waMessageId, phoneNumber, messageType }, 'inbound parsed')

        // Idempotency check via Redis (non-blocking — if Redis is down, process anyway)
        try {
          const idempotencyKey = `msg:${waMessageId}`
          const isNew = await redisConnection.set(idempotencyKey, '1', 'EX', 86400, 'NX')
          if (!isNew) {
            logger.info({ waMessageId }, 'duplicate message ignored')
            return
          }
        } catch (redisErr: any) {
          logger.warn({ waMessageId, err: redisErr.message }, 'idempotency check skipped — redis unavailable')
        }

        // Reply-button callbacks arrive as interactive messages. The payload contains
        // the session ID, while the sender number authorizes access to that session.
        if (messageType === 'interactive' && msg.interactive?.type === 'button_reply') {
          const buttonId: string | undefined = msg.interactive.button_reply?.id
          if (buttonId?.startsWith('summary:')) {
            const sessionId = buttonId.slice('summary:'.length)
            processSummaryRequest(phoneNumber, sessionId, waMessageId).catch((err) =>
              logger.error({ waMessageId, phoneNumber, sessionId, err: err.message }, 'unhandled summary error')
            )
            return
          }
        }

        // Handle unsupported types
        const isAudio = messageType === 'audio'
        const isAudioDocument = messageType === 'document' &&
          (msg.document?.mime_type ?? '').startsWith('audio/')
        if (!isAudio && !isAudioDocument) {
          await sendTextMessage(phoneNumber, UNSUPPORTED_MSG)
          logger.info({ waMessageId, messageType }, 'unsupported message type')
          return
        }

        const mediaObj = isAudio ? msg.audio : msg.document
        const mediaId: string = mediaObj?.id
        const mimeType: string = mediaObj?.mime_type ?? 'audio/ogg'

        // Fire and forget — process in background without blocking the response
        processTranscription({ waMessageId, phoneNumber, mediaId, mimeType }).catch((err) =>
          logger.error({ waMessageId, err: err.message }, 'unhandled transcription error')
        )

        logger.info({ waMessageId }, 'transcription started in background')
      } catch (err: any) {
        logger.error({ err: err.message }, 'error handling webhook')
      }
    }
  )
}
