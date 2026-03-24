import { Worker, Job } from 'bullmq'
import { redisConnection } from '../lib/queue'
import logger from '../lib/logger'
import { getMediaUrl, downloadMedia, sendTextMessage } from '../services/whatsapp'
import { transcribeAudio } from '../services/transcription'

export interface TranscriptionJobData {
  waMessageId: string
  phoneNumber: string
  mediaId: string
  mimeType: string
}

const MESSAGES = {
  success: (transcript: string) => `Here's your transcript:\n\n${transcript}`,
  failure: "Sorry, I couldn't transcribe that audio. Please try again.",
  tempIssue: 'Sorry, there was a temporary issue processing your audio. Please resend it in a moment.',
}

async function setJobState(waMessageId: string, state: Record<string, string>) {
  await redisConnection.hset(`job:${waMessageId}`, state)
  await redisConnection.expire(`job:${waMessageId}`, 86400) // 24h TTL
}

async function processJob(job: Job<TranscriptionJobData>) {
  const { waMessageId, phoneNumber, mediaId, mimeType } = job.data
  const startTime = Date.now()

  logger.info({ waMessageId, phoneNumber }, 'transcription job started')
  await setJobState(waMessageId, { status: 'processing', startedAt: new Date().toISOString() })

  // 1. Download media
  let mediaBuffer: Buffer
  try {
    const { url } = await getMediaUrl(mediaId)
    logger.info({ waMessageId, mediaId }, 'media metadata fetched')

    mediaBuffer = await downloadMedia(url)
    logger.info({ waMessageId, mediaId }, 'media downloaded')
  } catch (err: any) {
    logger.error({ waMessageId, err: err.message }, 'media download failed')
    await setJobState(waMessageId, { status: 'failed', errorCode: 'MEDIA_DOWNLOAD_FAILED', errorMessage: err.message })
    await sendTextMessage(phoneNumber, MESSAGES.failure)
    return
  }

  // 2. Transcribe
  let transcriptText: string
  try {
    logger.info({ waMessageId }, 'transcription started')
    const result = await transcribeAudio(mediaBuffer, mimeType, waMessageId)
    transcriptText = result.transcriptText
    logger.info({ waMessageId, durationMs: result.durationMs }, 'transcription completed')
    await setJobState(waMessageId, {
      status: 'transcribed',
      providerLatencyMs: String(result.durationMs ?? 0),
      language: result.language ?? '',
    })
  } catch (err: any) {
    logger.error({ waMessageId, err: err.message }, 'transcription failed')
    await setJobState(waMessageId, { status: 'failed', errorCode: 'TRANSCRIPTION_FAILED', errorMessage: err.message })
    await sendTextMessage(phoneNumber, MESSAGES.tempIssue)
    return
  }

  // 3. Send reply
  try {
    const outboundId = await sendTextMessage(phoneNumber, MESSAGES.success(transcriptText))
    const totalLatencyMs = Date.now() - startTime
    await setJobState(waMessageId, {
      status: 'completed',
      outboundMessageId: outboundId,
      totalLatencyMs: String(totalLatencyMs),
    })
    logger.info({ waMessageId, totalLatencyMs }, 'job complete')
  } catch (err: any) {
    logger.error({ waMessageId, err: err.message }, 'outbound send failed')
    await setJobState(waMessageId, { status: 'outbound_failed', errorCode: 'OUTBOUND_FAILED', errorMessage: err.message })
  }
}

export function startWorker() {
  const bullmqConnection = {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
    maxRetriesPerRequest: null as null,
  }

  const worker = new Worker<TranscriptionJobData>('transcription', processJob, {
    connection: bullmqConnection,
    concurrency: 5,
  })

  worker.on('completed', (job) => logger.info({ jobId: job.id }, 'worker job completed'))
  worker.on('failed', (job, err) => logger.error({ jobId: job?.id, err: err.message }, 'worker job failed'))

  logger.info('transcription worker started')
  return worker
}
