import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import crypto from 'crypto'
import prisma from '../db/client'
import { transcriptionQueue } from '../lib/queue'
import logger from '../lib/logger'
import { sendTextMessage } from '../services/whatsapp'

const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN!
const APP_SECRET = process.env.WHATSAPP_APP_SECRET!

const UNSUPPORTED_MSG = 'Please send a WhatsApp voice note or audio file for transcription.'

function verifySignature(rawBody: Buffer, signature: string): boolean {
  if (!APP_SECRET) return true // skip in dev if not set
  const expected = `sha256=${crypto.createHmac('sha256', APP_SECRET).update(rawBody).digest('hex')}`
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
}

export default async function webhookRoutes(app: FastifyInstance) {
  // Meta webhook verification handshake
  app.get('/webhooks/whatsapp', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as Record<string, string>
    if (
      query['hub.mode'] === 'subscribe' &&
      query['hub.verify_token'] === VERIFY_TOKEN
    ) {
      logger.info('webhook verified')
      return reply.send(query['hub.challenge'])
    }
    return reply.status(403).send('Forbidden')
  })

  // Inbound webhook events
  app.post(
    '/webhooks/whatsapp',
    { config: { rawBody: true } },
    async (req: FastifyRequest, reply: FastifyReply) => {
      // Validate signature
      const signature = req.headers['x-hub-signature-256'] as string
      if (signature && !(req as any).rawBody) {
        logger.warn('missing raw body for signature check')
      }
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
        const entry = body?.entry?.[0]
        const changes = entry?.changes?.[0]
        const value = changes?.value

        // Ignore status updates
        if (value?.statuses) return

        const messages = value?.messages
        if (!messages?.length) return

        const msg = messages[0]
        const waMessageId: string = msg.id
        const phoneNumber: string = msg.from
        const contactId: string = value?.contacts?.[0]?.wa_id ?? phoneNumber
        const messageType: string = msg.type
        const timestampUtc = new Date(parseInt(msg.timestamp) * 1000)

        logger.info({ waMessageId, phoneNumber, messageType }, 'inbound parsed')

        // Idempotency check
        const existing = await prisma.inboundMessage.findUnique({ where: { waMessageId } })
        if (existing) {
          logger.info({ waMessageId }, 'duplicate message ignored')
          return
        }

        // Handle unsupported types
        if (messageType !== 'audio') {
          await prisma.inboundMessage.create({
            data: {
              waMessageId,
              waContactId: contactId,
              waPhoneNumber: phoneNumber,
              messageType,
              timestampUtc,
              status: 'unsupported',
            },
          })
          await sendTextMessage(phoneNumber, UNSUPPORTED_MSG)
          logger.info({ waMessageId, messageType }, 'unsupported message type')
          return
        }

        const mediaId: string = msg.audio?.id
        const mimeType: string = msg.audio?.mime_type ?? 'audio/ogg'

        // Store inbound message
        const inbound = await prisma.inboundMessage.create({
          data: {
            waMessageId,
            waContactId: contactId,
            waPhoneNumber: phoneNumber,
            messageType,
            mediaId,
            mimeType,
            timestampUtc,
            status: 'queued',
          },
        })

        // Create transcription job record
        const job = await prisma.transcriptionJob.create({
          data: { inboundMessageId: inbound.id },
        })

        // Enqueue async job
        await transcriptionQueue.add(
          'process',
          {
            inboundMessageId: inbound.id,
            jobId: job.id,
            waMessageId,
            phoneNumber,
            mediaId,
            mimeType,
          },
          { jobId: waMessageId } // deduplicate by waMessageId
        )

        logger.info({ waMessageId, jobId: job.id }, 'job enqueued')
      } catch (err: any) {
        logger.error({ err: err.message }, 'error handling webhook')
      }
    }
  )
}
