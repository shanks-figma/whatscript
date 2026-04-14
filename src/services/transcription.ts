import axios from 'axios'

const DEEPGRAM_API_KEY = process.env.TRANSCRIPTION_API_KEY!

export interface TranscriptResult {
  transcriptText: string
  language?: string
  confidence?: number
  durationMs?: number
}

export async function transcribeAudio(
  audioBuffer: Buffer,
  mimeType: string,
  _sourceMessageId: string
): Promise<TranscriptResult> {
  const start = Date.now()

  const res = await axios.post(
    'https://api.deepgram.com/v1/listen?punctuate=true&language=en',
    audioBuffer,
    {
      headers: {
        Authorization: `Token ${DEEPGRAM_API_KEY}`,
        'Content-Type': mimeType,
      },
      timeout: 60000,
    }
  )

  const alternative = res.data?.results?.channels?.[0]?.alternatives?.[0]
  if (!alternative) throw new Error('No transcription result from Deepgram')

  return {
    transcriptText: alternative.transcript,
    confidence: alternative.confidence,
    durationMs: Date.now() - start,
  }
}
