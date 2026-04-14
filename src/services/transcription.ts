import axios from 'axios'

const DEEPGRAM_API_KEY = process.env.TRANSCRIPTION_API_KEY!

export interface TranscriptResult {
  transcriptText: string
  language?: string
  confidence?: number
  durationMs?: number
}

function formatDiarizedTranscript(words: any[]): string {
  if (!words?.length) return ''

  const lines: string[] = []
  let currentSpeaker: number | null = null
  let currentText = ''

  for (const word of words) {
    const speaker = word.speaker ?? 0
    if (speaker !== currentSpeaker) {
      if (currentText.trim()) {
        lines.push(`*Speaker ${currentSpeaker}:* ${currentText.trim()}`)
      }
      currentSpeaker = speaker
      currentText = word.punctuated_word ?? word.word
    } else {
      currentText += ' ' + (word.punctuated_word ?? word.word)
    }
  }

  // Push last segment
  if (currentText.trim()) {
    lines.push(`*Speaker ${currentSpeaker}:* ${currentText.trim()}`)
  }

  return lines.join('\n\n')
}

export async function transcribeAudio(
  audioBuffer: Buffer,
  mimeType: string,
  _sourceMessageId: string
): Promise<TranscriptResult> {
  const start = Date.now()

  const res = await axios.post(
    'https://api.deepgram.com/v1/listen?punctuate=true&language=en&diarize=true',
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

  const words: any[] = alternative.words ?? []
  const hasDiarization = words.some((w) => w.speaker !== undefined)

  // Use dialogue format if multiple speakers detected, plain text otherwise
  const uniqueSpeakers = new Set(words.map((w) => w.speaker)).size
  const transcriptText =
    hasDiarization && uniqueSpeakers > 1
      ? formatDiarizedTranscript(words)
      : alternative.transcript

  return {
    transcriptText,
    confidence: alternative.confidence,
    durationMs: Date.now() - start,
  }
}
