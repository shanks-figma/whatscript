import { Worker, Job } from 'bullmq'
import { redisConnection } from '../lib/queue'
import prisma from '../db/client'
import logger from '../lib/logger'
import { getMediaUrl, downloadMedia, sendTextMessage } from '../services/whatsapp'
import { transcribeAudio } from '../services/transcription'

export interface TranscriptionJobData {
  inboundMessageId: string
  jobId: string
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

async function processJob(job: Job<TranscriptionJobData>) {
  const { inboundMessageId, jobId, waMessageId, phoneNumber, mediaId, mimeType } = job.data
  const startTime = Date.now()

  logger.info({ jobId, waMessageId, phoneNumber }, 'transcription job started')

  // Mark job in progress
  await prisma.transcriptionJob.update({
    where: { id: jobId },
    data: { jobStatus: 'processing', mediaDownloadStatus: 'started' },
  })

  // 1. Get media URL
  let mediaBuffer: Buffer
  try {
    const { url } = await getMediaUrl(mediaId)
    logger.info({ jobId, mediaId }, 'media metadata fetched')

    mediaBuffer = await downloadMedia(url)
    logger.info({ jobId, mediaId }, 'media downloaded')

    await prisma.transcriptionJob.update({
      where: { id: jobId },
      data: { mediaDownloadStatus: 'completed' },
    })
  } catch (err: any) {
    logger.error({ jobId, err: err.message }, 'media download failed')
    await prisma.transcriptionJob.update({
      where: { id: jobId },
      data: {
        jobStatus: 'failed',
        mediaDownloadStatus: 'failed',
        errorCode: 'MEDIA_DOWNLOAD_FAILED',
        errorMessage: err.message,
      },
    })
    await sendTextMessage(phoneNumber, MESSAGES.failure)
    return
  }

  // 2. Transcribe
  let transcriptText: string
  let transcriptLanguage: string | undefined
  let transcriptConfidence: number | undefined
  let providerLatencyMs: number | undefined

  try {
    await prisma.transcriptionJob.update({
      where: { id: jobId },
      data: { transcriptionStatus: 'started' },
    })
    logger.info({ jobId }, 'transcription started')

    const result = await transcribeAudio(mediaBuffer, mimeType, waMessageId)
    transcriptText = result.transcriptText
    transcriptLanguage = result.language
    transcriptConfidence = result.confidence
    providerLatencyMs = result.durationMs

    logger.info({ jobId }, 'transcription completed')

    await prisma.transcriptionJob.update({
      where: { id: jobId },
      data: {
        transcriptionStatus: 'completed',
        transcriptText,
        transcriptLanguage,
        transcriptConfidence,
        providerLatencyMs,
      },
    })
  } catch (err: any) {
    logger.error({ jobId, err: err.message }, 'transcription failed')
    await prisma.transcriptionJob.update({
      where: { id: jobId },
      data: {
        jobStatus: 'failed',
        transcriptionStatus: 'failed',
        errorCode: 'TRANSCRIPTION_FAILED',
        errorMessage: err.message,
      },
    })
    await sendTextMessage(phoneNumber, MESSAGES.tempIssue)
    return
  }

  // 3. Send reply
  try {
    await prisma.transcriptionJob.update({
      where: { id: jobId },
      data: { outboundStatus: 'sending' },
    })

    const outboundMessageId = await sendTextMessage(phoneNumber, MESSAGES.success(transcriptText))

    const totalLatencyMs = Date.now() - startTime

    await prisma.$transaction([
      prisma.transcriptionJob.update({
        where: { id: jobId },
        data: {
          jobStatus: 'completed',
          outboundStatus: 'sent',
          totalLatencyMs,
        },
      }),
      prisma.outboundMessage.create({
        data: {
          inboundMessageId,
          waOutboundMessageId: outboundMessageId,
          recipientPhone: phoneNumber,
          messageBody: MESSAGES.success(transcriptText),
          sendStatus: 'sent',
        },
      }),
    ])

    logger.info({ jobId, totalLatencyMs }, 'outbound sent, job complete')
  } catch (err: any) {
    logger.error({ jobId, err: err.message }, 'outbound send failed')
    await prisma.transcriptionJob.update({
      where: { id: jobId },
      data: {
        outboundStatus: 'failed',
        errorCode: 'OUTBOUND_FAILED',
        errorMessage: err.message,
      },
    })
  }
}

export function startWorker() {
  const worker = new Worker<TranscriptionJobData>('transcription', processJob, {
    connection: redisConnection,
    concurrency: 5,
  })

  worker.on('completed', (job) => {
    logger.info({ jobId: job.id }, 'worker job completed')
  })

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, 'worker job failed')
  })

  logger.info('transcription worker started')
  return worker
}
