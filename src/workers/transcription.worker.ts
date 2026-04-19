import { redisConnection } from '../lib/queue'
import logger from '../lib/logger'
import { getMediaUrl, downloadMedia, sendTextMessage, markAsRead, sendReaction } from '../services/whatsapp'
import { transcribeAudio } from '../services/transcription'

export interface TranscriptionJobData {
  waMessageId: string
  phoneNumber: string
  mediaId: string | null
  mimeType: string
  /** Set for direct-upload jobs (no WhatsApp). Redis key holding base64 audio. */
  audioKey?: string
}

const MESSAGES = {
  success: (transcript: string) => `Here's your transcript:\n\n${transcript}`,
  failure: "Sorry, I couldn't transcribe that audio. Please try again.",
  tempIssue: 'Sorry, there was a temporary issue processing your audio. Please resend it in a moment.',
}

async function setJobState(waMessageId: string, state: Record<string, string>) {
  try {
    await redisConnection.hset(`job:${waMessageId}`, state)
    await redisConnection.expire(`job:${waMessageId}`, 86400)
  } catch (err: any) {
    logger.warn({ waMessageId, err: err.message }, 'job state update skipped — redis unavailable')
  }
}

export async function processTranscription(data: TranscriptionJobData): Promise<void> {
  const { waMessageId, phoneNumber, mediaId, mimeType, audioKey } = data
  const startTime = Date.now()

  logger.info({ waMessageId, phoneNumber }, 'transcription started')
  await setJobState(waMessageId, { status: 'processing', startedAt: new Date().toISOString() })

  // Show read receipt + ⏳ reaction so user knows we're working on it
  if (phoneNumber !== 'direct') {
    await markAsRead(waMessageId)
    await sendReaction(phoneNumber, waMessageId, '⏳')
  }

  // 1. Obtain media buffer
  let mediaBuffer: Buffer
  try {
    if (audioKey) {
      const b64 = await redisConnection.get(audioKey)
      if (!b64) throw new Error('Audio data expired or missing in Redis')
      mediaBuffer = Buffer.from(b64, 'base64')
      await redisConnection.del(audioKey)
      logger.info({ waMessageId }, 'media loaded from redis (direct upload)')
    } else {
      const { url } = await getMediaUrl(mediaId!)
      mediaBuffer = await downloadMedia(url)
      logger.info({ waMessageId }, 'media downloaded from WhatsApp')
    }
  } catch (err: any) {
    logger.error({ waMessageId, err: err.message }, 'media download failed')
    await setJobState(waMessageId, { status: 'failed', errorCode: 'MEDIA_DOWNLOAD_FAILED', errorMessage: err.message })
    if (phoneNumber !== 'direct') await sendTextMessage(phoneNumber, MESSAGES.failure)
    return
  }

  // 2. Transcribe
  let transcriptText: string
  try {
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
    if (phoneNumber !== 'direct') await sendTextMessage(phoneNumber, MESSAGES.tempIssue)
    return
  }

  // 3. Send reply (skip for direct-upload jobs — result is stored in Redis)
  const totalLatencyMs = Date.now() - startTime
  if (phoneNumber === 'direct') {
    await setJobState(waMessageId, { status: 'completed', transcriptText, totalLatencyMs: String(totalLatencyMs) })
    logger.info({ waMessageId, totalLatencyMs }, 'direct job complete')
    return
  }

  try {
    const outboundId = await sendTextMessage(phoneNumber, MESSAGES.success(transcriptText))
    await sendReaction(phoneNumber, waMessageId, '✅')
    await setJobState(waMessageId, { status: 'completed', outboundMessageId: outboundId, totalLatencyMs: String(totalLatencyMs) })
    logger.info({ waMessageId, totalLatencyMs }, 'job complete')
  } catch (err: any) {
    logger.error({ waMessageId, err: err.message }, 'outbound send failed')
    await setJobState(waMessageId, { status: 'outbound_failed', errorCode: 'OUTBOUND_FAILED', errorMessage: err.message })
  }
}
