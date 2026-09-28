import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { v4 as uuidv4 } from 'uuid'
import { transcribeAudio } from '../services/transcription'
import { generateMeetingNotes } from '../services/notes'
import { createSession } from '../services/sessionStore'
import { redisConnection } from '../lib/queue'
import { processTranscription } from '../workers/transcription.worker'
import logger from '../lib/logger'

export default async function transcribeRoutes(app: FastifyInstance) {
  /**
   * POST /transcribe
   * Upload an audio file and get back the transcript synchronously.
   */
  app.post('/transcribe', async (req: FastifyRequest, reply: FastifyReply) => {
    const data = await req.file()
    if (!data) {
      return reply.status(400).send({ error: 'No audio file provided. Send a multipart/form-data request with an "audio" field.' })
    }

    const mimeType = data.mimetype || 'audio/ogg'
    const messageId = uuidv4()
    const language = (req.query as any).language as string | undefined

    const chunks: Buffer[] = []
    for await (const chunk of data.file) chunks.push(chunk)
    const audioBuffer = Buffer.concat(chunks)

    if (audioBuffer.length === 0) {
      return reply.status(400).send({ error: 'Uploaded file is empty.' })
    }

    logger.info({ messageId, mimeType, bytes: audioBuffer.length, language }, 'direct transcription request received')

    try {
      const result = await transcribeAudio(audioBuffer, mimeType, messageId, language)
      logger.info({ messageId, durationMs: result.durationMs }, 'direct transcription completed')

      const notes = await generateMeetingNotes(result.transcriptText)

      // Persist session to disk (non-fatal if it fails)
      let sessionId: string | undefined
      try {
        const session = createSession({
          filename: data.filename ?? 'recording',
          mimeType,
          audioBuffer,
          transcript: result.transcriptText,
          notes,
          durationMs: result.durationMs,
        })
        sessionId = session.id
      } catch (err: any) {
        logger.warn({ err: err.message }, 'session save failed')
      }

      return reply.send({
        messageId,
        sessionId,
        transcriptText: result.transcriptText,
        language: result.language,
        confidence: result.confidence,
        durationMs: result.durationMs,
        notes,
      })
    } catch (err: any) {
      logger.error({ messageId, err: err.message }, 'direct transcription failed')
      return reply.status(500).send({ error: 'Transcription failed.', detail: err.message })
    }
  })

  /**
   * POST /transcribe/async
   * Upload an audio file, process in background, poll GET /results/:jobId.
   */
  app.post('/transcribe/async', async (req: FastifyRequest, reply: FastifyReply) => {
    const data = await req.file()
    if (!data) {
      return reply.status(400).send({ error: 'No audio file provided.' })
    }

    const mimeType = data.mimetype || 'audio/ogg'
    const jobId = uuidv4()

    const chunks: Buffer[] = []
    for await (const chunk of data.file) chunks.push(chunk)
    const audioBuffer = Buffer.concat(chunks)

    if (audioBuffer.length === 0) {
      return reply.status(400).send({ error: 'Uploaded file is empty.' })
    }

    // Store audio in Redis temporarily so the background process can read it
    const audioKey = `audio:${jobId}`
    await redisConnection.set(audioKey, audioBuffer.toString('base64'), 'EX', 86400)

    // Fire and forget
    processTranscription({ waMessageId: jobId, phoneNumber: 'direct', mediaId: null, mimeType, audioKey }).catch((err) =>
      logger.error({ jobId, err: err.message }, 'async transcription error')
    )

    logger.info({ jobId, bytes: audioBuffer.length }, 'async transcription started')
    return reply.status(202).send({ jobId, statusUrl: `/results/${jobId}` })
  })

  /**
   * GET /results/:jobId
   * Poll for the status and result of a transcription job.
   */
  app.get('/results/:jobId', async (req: FastifyRequest, reply: FastifyReply) => {
    const { jobId } = req.params as { jobId: string }
    const state = await redisConnection.hgetall(`job:${jobId}`)

    if (!state || Object.keys(state).length === 0) {
      return reply.status(404).send({ error: 'Job not found or expired.' })
    }

    return reply.send({ jobId, ...state })
  })
}
