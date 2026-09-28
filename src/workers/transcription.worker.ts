import { redisConnection } from '../lib/queue'
import logger from '../lib/logger'
import {
  getMediaUrl,
  downloadMedia,
  sendTextMessage,
  sendTranscript,
  sendSummaryPrompt,
  formatMeetingNotes,
  markAsRead,
  sendReaction,
} from '../services/whatsapp'
import { transcribeAudio } from '../services/transcription'
import { transliterateHindiToLatin } from '../services/transliteration'
import { generateMeetingNotes } from '../services/notes'
import { getAudioDurationSeconds } from '../lib/audio-duration'
import { getUsedSeconds, addUsage, getUsedSummaries, addSummaryUsage } from '../lib/db'
import { createSession, getSessionForPhone, saveSessionNotes } from '../services/sessionStore'

const MONTHLY_LIMIT_MINUTES = parseInt(process.env.MONTHLY_TRANSCRIPTION_LIMIT_MINUTES ?? '300', 10)
const MONTHLY_LIMIT_SECONDS = MONTHLY_LIMIT_MINUTES * 60
const MONTHLY_SUMMARY_LIMIT = parseInt(process.env.MONTHLY_SUMMARY_LIMIT ?? '5', 10)
const currentMonth = () => new Date().toISOString().slice(0, 7) // "2026-09" — resets on the 1st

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
  limitExceeded: (remainingMin: number) =>
    `You've hit your monthly transcription limit (${MONTHLY_LIMIT_MINUTES} min/month). ` +
    (remainingMin > 0
      ? `You have about ${remainingMin} min left this month — try a shorter clip.`
      : `Your quota resets at the start of next month.`),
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

  // 2. Enforce the monthly per-number quota before spending anything on transcription.
  // Skipped for direct/web uploads — there's no stable per-user identity there yet.
  let audioSeconds = 0
  if (phoneNumber !== 'direct') {
    audioSeconds = await getAudioDurationSeconds(mediaBuffer).catch((err) => {
      logger.warn({ waMessageId, err: err.message }, 'duration probe failed — allowing through uncounted')
      return 0
    })

    const used = getUsedSeconds(phoneNumber, currentMonth())
    if (used + audioSeconds > MONTHLY_LIMIT_SECONDS) {
      const remainingMin = Math.max(0, Math.floor((MONTHLY_LIMIT_SECONDS - used) / 60))
      logger.info({ waMessageId, phoneNumber, usedSeconds: used, audioSeconds }, 'monthly limit exceeded')
      await setJobState(waMessageId, { status: 'limit_exceeded' })
      await sendTextMessage(phoneNumber, MESSAGES.limitExceeded(remainingMin))
      await sendReaction(phoneNumber, waMessageId, '⏱️')
      return
    }
  }

  // 3. Transcribe
  let transcriptText: string
  try {
    const result = await transcribeAudio(mediaBuffer, mimeType, waMessageId)
    transcriptText = await transliterateHindiToLatin(result.transcriptText)
    logger.info({ waMessageId, durationMs: result.durationMs }, 'transcription completed')
    await setJobState(waMessageId, {
      status: 'transcribed',
      providerLatencyMs: String(result.durationMs ?? 0),
      language: result.language ?? '',
    })
    if (phoneNumber !== 'direct') addUsage(phoneNumber, currentMonth(), audioSeconds)
  } catch (err: any) {
    logger.error({ waMessageId, err: err.message }, 'transcription failed')
    await setJobState(waMessageId, { status: 'failed', errorCode: 'TRANSCRIPTION_FAILED', errorMessage: err.message })
    if (phoneNumber !== 'direct') await sendTextMessage(phoneNumber, MESSAGES.tempIssue)
    return
  }

  // 4. Send reply (skip for direct-upload jobs — result is stored in Redis)
  const totalLatencyMs = Date.now() - startTime
  if (phoneNumber === 'direct') {
    await setJobState(waMessageId, { status: 'completed', transcriptText, totalLatencyMs: String(totalLatencyMs) })
    logger.info({ waMessageId, totalLatencyMs }, 'direct job complete')
    return
  }

  try {
    const outboundId = await sendTranscript(phoneNumber, transcriptText)

    // Store the WhatsApp recording and transcript before offering optional AI notes.
    // Without a durable session, a button click cannot be securely tied to this sender.
    try {
      const extension = mimeType.split('/')[1]?.split(';')[0] || 'ogg'
      const session = createSession({
        phoneNumber,
        filename: `whatsapp-${waMessageId}.${extension}`,
        mimeType,
        audioBuffer: mediaBuffer,
        transcript: transcriptText,
        notes: null,
      })
      await sendSummaryPrompt(phoneNumber, session.id)
    } catch (err: any) {
      logger.warn({ waMessageId, err: err.message }, 'summary prompt skipped — session save failed')
    }

    await sendReaction(phoneNumber, waMessageId, '✅')
    await setJobState(waMessageId, { status: 'completed', outboundMessageId: outboundId, totalLatencyMs: String(totalLatencyMs) })
    logger.info({ waMessageId, totalLatencyMs }, 'job complete')
  } catch (err: any) {
    logger.error({ waMessageId, err: err.message }, 'outbound send failed')
    await setJobState(waMessageId, { status: 'outbound_failed', errorCode: 'OUTBOUND_FAILED', errorMessage: err.message })
  }
}

export async function processSummaryRequest(
  phoneNumber: string,
  sessionId: string,
  buttonMessageId: string
): Promise<void> {
  const session = getSessionForPhone(sessionId, phoneNumber)
  if (!session?.transcript) {
    await sendTextMessage(phoneNumber, 'That transcription is no longer available for a summary.')
    return
  }

  if (session.notes) {
    await sendTextMessage(phoneNumber, formatMeetingNotes(session.notes))
    return
  }

  const month = currentMonth()
  const usedSummaries = getUsedSummaries(phoneNumber, month)
  if (usedSummaries >= MONTHLY_SUMMARY_LIMIT) {
    await sendTextMessage(
      phoneNumber,
      `You've used your ${MONTHLY_SUMMARY_LIMIT} AI summaries for this month. Your quota resets next month.`
    )
    return
  }

  await sendReaction(phoneNumber, buttonMessageId, '⏳')
  await sendTextMessage(phoneNumber, 'Creating your AI meeting summary...')
  const notes = await generateMeetingNotes(session.transcript)
  if (!notes) {
    await sendTextMessage(phoneNumber, "Sorry, I couldn't create a summary right now. Please try again shortly.")
    return
  }

  saveSessionNotes(session.id, notes)
  addSummaryUsage(phoneNumber, month)
  await sendTextMessage(phoneNumber, formatMeetingNotes(notes))
  await sendReaction(phoneNumber, buttonMessageId, '✅')
  logger.info({ phoneNumber, sessionId }, 'AI summary sent')
}
