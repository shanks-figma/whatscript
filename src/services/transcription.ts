import axios from 'axios'

const TRANSCRIPTION_API_URL = process.env.TRANSCRIPTION_API_URL!
const TRANSCRIPTION_API_KEY = process.env.TRANSCRIPTION_API_KEY!

export interface TranscriptResult {
  transcriptText: string
  language?: string
  confidence?: number
  durationMs?: number
}

export async function transcribeAudio(
  audioBuffer: Buffer,
  mimeType: string,
  sourceMessageId: string
): Promise<TranscriptResult> {
  const start = Date.now()

  const FormData = (await import('form-data')).default
  const form = new FormData()
  form.append('audio', audioBuffer, {
    filename: 'audio.ogg',
    contentType: mimeType,
  })
  form.append('source_message_id', sourceMessageId)

  const res = await axios.post(`${TRANSCRIPTION_API_URL}/transcriptions/create`, form, {
    headers: {
      ...form.getHeaders(),
      Authorization: `Bearer ${TRANSCRIPTION_API_KEY}`,
    },
    timeout: 60000,
  })

  return {
    transcriptText: res.data.transcript_text,
    language: res.data.language,
    confidence: res.data.confidence,
    durationMs: Date.now() - start,
  }
}
