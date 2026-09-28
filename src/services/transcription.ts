import axios from 'axios'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { writeFile, readFile, unlink } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import logger from '../lib/logger'
import FormData from 'form-data'

const execFileAsync = promisify(execFile)

const DEEPGRAM_API_KEY = process.env.TRANSCRIPTION_API_KEY!
const GROQ_API_KEY = process.env.GROQ_API_KEY!
const GLADIA_API_KEY = process.env.GLADIA_API_KEY
const AZURE_SPEECH_ENDPOINT = process.env.AZURE_SPEECH_ENDPOINT
const AZURE_SPEECH_KEY = process.env.AZURE_SPEECH_KEY

const AZURE_TRANSCRIBE_PATH = '/speechtotext/transcriptions:transcribe?api-version=2025-10-15'

export interface TranscriptResult {
  transcriptText: string
  language?: string
  confidence?: number
  durationMs?: number
}

interface AzurePhrase {
  text?: string
  display?: string
  speaker?: string | number
  locale?: string
  confidence?: number
}

/** MAI accepts WAV, MP3, and FLAC. Convert WhatsApp's OPUS/OGG voice notes first. */
async function convertForMai(buffer: Buffer, mimeType: string): Promise<{ buffer: Buffer; mimeType: string; extension: string }> {
  const supportedFormats: Record<string, { mimeType: string; extension: string }> = {
    'audio/mpeg': { mimeType: 'audio/mpeg', extension: 'mp3' },
    'audio/mp3': { mimeType: 'audio/mpeg', extension: 'mp3' },
    'audio/wav': { mimeType: 'audio/wav', extension: 'wav' },
    'audio/x-wav': { mimeType: 'audio/wav', extension: 'wav' },
    'audio/flac': { mimeType: 'audio/flac', extension: 'flac' },
    'audio/x-flac': { mimeType: 'audio/flac', extension: 'flac' },
  }
  const existing = supportedFormats[mimeType.split(';')[0].toLowerCase()]
  if (existing) return { buffer, ...existing }

  const inputPath = join(tmpdir(), `mai-input-${Date.now()}-${Math.random().toString(36).slice(2)}.audio`)
  const outputPath = join(tmpdir(), `mai-output-${Date.now()}-${Math.random().toString(36).slice(2)}.mp3`)
  await writeFile(inputPath, buffer)
  try {
    await execFileAsync('ffmpeg', [
      '-i', inputPath,
      '-ar', '16000',
      '-ac', '1',
      '-b:a', '64k',
      '-f', 'mp3',
      outputPath,
      '-y',
    ])
    return { buffer: await readFile(outputPath), mimeType: 'audio/mpeg', extension: 'mp3' }
  } finally {
    await unlink(inputPath).catch(() => {})
    await unlink(outputPath).catch(() => {})
  }
}

function formatAzurePhrases(phrases: AzurePhrase[], fallbackText: string): string {
  const usable = phrases
    .map((phrase) => ({ ...phrase, text: (phrase.display ?? phrase.text ?? '').trim() }))
    .filter((phrase) => phrase.text)
  const speakerIds = new Set(usable.map((phrase) => phrase.speaker).filter((speaker) => speaker !== undefined))

  if (speakerIds.size < 2) return fallbackText || usable.map((phrase) => phrase.text).join(' ')

  // Azure can use zero-based or arbitrary speaker IDs. Map labels in appearance
  // order so user-facing transcripts always begin at Speaker 1.
  const labels = new Map<string | number, number>()
  const lines: Array<{ speaker: number; text: string }> = []
  for (const phrase of usable) {
    if (phrase.speaker === undefined) continue
    let speaker = labels.get(phrase.speaker)
    if (!speaker) {
      speaker = labels.size + 1
      labels.set(phrase.speaker, speaker)
    }

    const previous = lines[lines.length - 1]
    if (previous?.speaker === speaker) previous.text += ` ${phrase.text}`
    else lines.push({ speaker, text: phrase.text! })
  }

  return lines.map((line) => `Speaker ${line.speaker}: ${line.text}`).join('\n\n') || fallbackText
}

async function transcribeWithMai(buffer: Buffer, mimeType: string): Promise<TranscriptResult> {
  if (!AZURE_SPEECH_ENDPOINT || !AZURE_SPEECH_KEY) {
    throw new Error('Azure Speech credentials are not configured')
  }

  const start = Date.now()
  const audio = await convertForMai(buffer, mimeType)
  const form = new FormData()
  form.append(
    'definition',
    JSON.stringify({
      enhancedMode: {
        enabled: true,
        model: 'MAI-Transcribe-2',
        modelOptions: { transcribeStyle: 'clean', timestamps: 'segment' },
      },
      diarization: { enabled: true },
    })
  )
  form.append('audio', audio.buffer, {
    filename: `voice-note.${audio.extension}`,
    contentType: audio.mimeType,
  })

  const endpoint = `${AZURE_SPEECH_ENDPOINT.replace(/\/+$/, '')}${AZURE_TRANSCRIBE_PATH}`
  const response = await axios.post(endpoint, form, {
    headers: {
      ...form.getHeaders(),
      'Ocp-Apim-Subscription-Key': AZURE_SPEECH_KEY,
    },
    maxBodyLength: Infinity,
    timeout: 15 * 60 * 1000,
  })

  const phrases: AzurePhrase[] = response.data?.phrases ?? []
  const fallbackText = response.data?.combinedPhrases?.map((phrase: AzurePhrase) => phrase.text ?? '').join(' ').trim() ?? ''
  const transcriptText = formatAzurePhrases(phrases, fallbackText)
  if (!transcriptText) throw new Error('MAI-Transcribe-2 returned an empty transcript')

  logger.info(
    { phrases: phrases.length, speakers: new Set(phrases.map((phrase) => phrase.speaker)).size },
    'MAI-Transcribe-2 transcription complete'
  )
  return {
    transcriptText,
    language: phrases.find((phrase) => phrase.locale)?.locale,
    confidence: phrases.find((phrase) => phrase.confidence !== undefined)?.confidence,
    durationMs: Date.now() - start,
  }
}

// Compress audio to under 24MB for Groq's 25MB limit
async function compressAudio(buffer: Buffer, mimeType: string): Promise<{ buffer: Buffer; mimeType: string }> {
  const ext = mimeType.includes('mp4') || mimeType.includes('m4a') ? 'm4a' : 'mp3'
  const inputPath = join(tmpdir(), `input-${Date.now()}.${ext}`)
  const outputPath = join(tmpdir(), `compressed-${Date.now()}.mp3`)

  await writeFile(inputPath, buffer)
  try {
    await execFileAsync('ffmpeg', ['-i', inputPath, '-ar', '16000', '-ac', '1', '-b:a', '64k', '-f', 'mp3', outputPath, '-y'])
    const compressed = await readFile(outputPath)
    return { buffer: compressed, mimeType: 'audio/mpeg' }
  } finally {
    await unlink(inputPath).catch(() => {})
    await unlink(outputPath).catch(() => {})
  }
}

const GLADIA_BASE = 'https://api.gladia.io/v2'
const POLL_INTERVAL_MS = 5000
const POLL_TIMEOUT_MS = 20 * 60 * 1000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// Gladia Solaria-1 — native code-switching plus diarization in one pass, so
// there is no second engine to align against and no prompt to leak.
async function transcribeWithGladia(
  buffer: Buffer,
  mimeType: string,
  language?: string
): Promise<TranscriptResult> {
  const start = Date.now()
  const headers = { 'x-gladia-key': GLADIA_API_KEY! }

  const form = new FormData()
  const ext = mimeType.includes('mp4') || mimeType.includes('m4a') ? 'm4a' : 'mp3'
  form.append('audio', buffer, { filename: `audio.${ext}`, contentType: mimeType })

  const upload = await axios.post(`${GLADIA_BASE}/upload`, form, {
    headers: { ...headers, ...form.getHeaders() },
    maxBodyLength: Infinity,
    timeout: 600000,
  })

  const audioUrl = upload.data?.audio_url
  if (!audioUrl) throw new Error('Gladia upload returned no audio_url')
  logger.info({ durationSec: upload.data?.audio_metadata?.audio_duration }, 'uploaded to Gladia')

  const job = await axios.post(
    `${GLADIA_BASE}/pre-recorded`,
    {
      audio_url: audioUrl,
      diarization: true,
      language_config: language
        ? { languages: [language], code_switching: true }
        : { code_switching: true },
    },
    { headers, timeout: 60000 }
  )

  const resultUrl = job.data?.result_url ?? `${GLADIA_BASE}/pre-recorded/${job.data?.id}`
  logger.info({ id: job.data?.id }, 'Gladia job submitted, polling')

  const deadline = Date.now() + POLL_TIMEOUT_MS
  let payload: any
  while (true) {
    if (Date.now() > deadline) throw new Error('Gladia transcription timed out')
    await sleep(POLL_INTERVAL_MS)

    const poll = await axios.get(resultUrl, { headers, timeout: 60000 })
    const status = poll.data?.status

    if (status === 'done') {
      payload = poll.data
      break
    }
    if (status === 'error') {
      throw new Error(`Gladia failed: ${JSON.stringify(poll.data?.error ?? poll.data)}`)
    }
  }

  const transcription = payload?.result?.transcription
  const utterances: any[] = transcription?.utterances ?? []

  // Log the shape once so a schema change surfaces as a log line, not a crash.
  if (!utterances.length) {
    logger.warn({ resultKeys: Object.keys(payload?.result ?? {}) }, 'Gladia returned no utterances')
  }

  const speakers = new Set(utterances.map((u) => u.speaker))
  const transcriptText =
    speakers.size > 1 ? formatUtterances(utterances) : transcription?.full_transcript ?? ''

  logger.info(
    { utterances: utterances.length, speakers: speakers.size, languages: transcription?.languages },
    'Gladia transcription complete'
  )

  return {
    transcriptText,
    language: transcription?.languages?.[0] ?? language,
    durationMs: Date.now() - start,
  }
}

// Consecutive utterances from one speaker read as a single turn.
function formatUtterances(utterances: any[]): string {
  const lines: string[] = []
  let currentSpeaker: unknown = null
  let currentText = ''

  for (const u of utterances) {
    const text = (u.text ?? '').trim()
    if (!text) continue

    if (u.speaker !== currentSpeaker) {
      if (currentText) lines.push(`Speaker ${Number(currentSpeaker) + 1}: ${currentText}`)
      currentSpeaker = u.speaker
      currentText = text
    } else {
      currentText += ' ' + text
    }
  }
  if (currentText) lines.push(`Speaker ${Number(currentSpeaker) + 1}: ${currentText}`)

  return lines.join('\n\n')
}

// Groq Whisper — best for Hinglish, returns word-level timestamps
async function transcribeWithGroq(buffer: Buffer, mimeType: string): Promise<any> {
  const form = new FormData()
  form.append('file', buffer, { filename: 'audio.mp3', contentType: mimeType })
  form.append('model', 'whisper-large-v3')
  form.append('response_format', 'verbose_json')
  form.append('timestamp_granularities[]', 'word')
  // Whisper's prompt is prior-context, not an instruction — it continues the text
  // rather than obeying it, so this is a style sample. Instruction-style wording
  // here gets transcribed verbatim into the output.
  form.append(
    'prompt',
    'Haan toh main ye keh raha tha ki hum log kal meeting rakh lete hain. Budget finalize karna hai aur timeline bhi discuss karni hai.'
  )
  form.append('temperature', '0')

  const res = await axios.post('https://api.groq.com/openai/v1/audio/transcriptions', form, {
    headers: { Authorization: `Bearer ${GROQ_API_KEY}`, ...form.getHeaders() },
    maxBodyLength: Infinity,
    timeout: 300000,
  })
  return res.data
}

// Deepgram nova-2 — used only for speaker diarization labels
interface SpeakerTurn {
  start: number
  end: number
  speaker: number
}

interface AlignedWord {
  word: string
  speaker: number
  start: number
  end: number
}

// Deepgram utterances give contiguous speaker turns rather than loose per-word
// labels — a stray word can't flip the speaker mid-sentence.
async function getSpeakerTurns(buffer: Buffer, mimeType: string): Promise<SpeakerTurn[]> {
  const params = new URLSearchParams({
    model: 'nova-2',
    punctuate: 'true',
    diarize: 'true',
    utterances: 'true',
    detect_language: 'true',
  })

  const res = await axios.post(`https://api.deepgram.com/v1/listen?${params.toString()}`, buffer, {
    headers: { Authorization: `Token ${DEEPGRAM_API_KEY}`, 'Content-Type': mimeType },
    maxBodyLength: Infinity,
    timeout: 300000,
  })

  const utterances: any[] = res.data?.results?.utterances ?? []
  return utterances
    .map((u) => ({ start: u.start, end: u.end, speaker: u.speaker ?? 0 }))
    .sort((a, b) => a.start - b.start)
}

// Binary search for the turn containing t; falls back to the nearer neighbour
// when t lands in a gap between turns.
function speakerAt(turns: SpeakerTurn[], t: number): number {
  let lo = 0
  let hi = turns.length - 1

  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (t < turns[mid].start) hi = mid - 1
    else if (t > turns[mid].end) lo = mid + 1
    else return turns[mid].speaker
  }

  const before = turns[hi]
  const after = turns[lo]
  if (!before) return after.speaker
  if (!after) return before.speaker
  return t - before.end <= after.start - t ? before.speaker : after.speaker
}

function alignSpeakers(groqWords: any[], turns: SpeakerTurn[]): AlignedWord[] {
  return groqWords.map((gw) => {
    const start = gw.start ?? 0
    const end = gw.end ?? start
    return {
      word: gw.word,
      speaker: turns.length ? speakerAt(turns, (start + end) / 2) : 0,
      start,
      end,
    }
  })
}

// A real speaker turn is rarely a couple of words — anything shorter than this
// is alignment noise at a handoff, so absorb it into the surrounding speech.
const MIN_RUN_WORDS = 5
const MIN_RUN_SECONDS = 1.0

function runsOf(words: AlignedWord[]): Array<{ speaker: number; from: number; to: number }> {
  const runs: Array<{ speaker: number; from: number; to: number }> = []
  for (let i = 0; i < words.length; i++) {
    const last = runs[runs.length - 1]
    if (last && last.speaker === words[i].speaker) last.to = i
    else runs.push({ speaker: words[i].speaker, from: i, to: i })
  }
  return runs
}

function smoothSpeakers(words: AlignedWord[]): AlignedWord[] {
  const out = words.map((w) => ({ ...w }))

  // Absorbing a run changes its neighbours' adjacency, so re-run until stable.
  for (let pass = 0; pass < 5; pass++) {
    const runs = runsOf(out)
    if (runs.length < 2) break

    let changed = false
    for (let r = 0; r < runs.length; r++) {
      const run = runs[r]
      const wordCount = run.to - run.from + 1
      const duration = out[run.to].end - out[run.from].start
      if (wordCount >= MIN_RUN_WORDS || duration >= MIN_RUN_SECONDS) continue

      const prev = runs[r - 1]
      const next = runs[r + 1]
      let target: number | null = null

      if (prev && next && prev.speaker === next.speaker) target = prev.speaker
      else if (prev && next) {
        const prevLen = prev.to - prev.from + 1
        const nextLen = next.to - next.from + 1
        target = prevLen >= nextLen ? prev.speaker : next.speaker
      } else if (prev) target = prev.speaker
      else if (next) target = next.speaker

      if (target === null || target === run.speaker) continue
      for (let i = run.from; i <= run.to; i++) out[i].speaker = target
      changed = true
    }

    if (!changed) break
  }

  return out
}

function formatAligned(words: AlignedWord[]): string {
  if (!words.length) return ''
  const lines: string[] = []
  let currentSpeaker = words[0].speaker
  let currentText = words[0].word

  for (let i = 1; i < words.length; i++) {
    const { word, speaker } = words[i]
    if (speaker !== currentSpeaker) {
      lines.push(`Speaker ${currentSpeaker + 1}: ${currentText.trim()}`)
      currentSpeaker = speaker
      currentText = word
    } else {
      currentText += ' ' + word
    }
  }
  if (currentText.trim()) lines.push(`Speaker ${currentSpeaker + 1}: ${currentText.trim()}`)
  return lines.join('\n\n')
}

export async function transcribeAudio(
  audioBuffer: Buffer,
  mimeType: string,
  _sourceMessageId: string,
  language?: string
): Promise<TranscriptResult> {
  const start = Date.now()

  // MAI is the primary provider when Azure Speech credentials are configured.
  // If preview availability or the diarization limit rejects a recording, keep
  // the existing providers available so a user never loses a transcription.
  if (AZURE_SPEECH_ENDPOINT && AZURE_SPEECH_KEY) {
    try {
      return await transcribeWithMai(audioBuffer, mimeType)
    } catch (err: any) {
      logger.warn({ err: err.message }, 'MAI-Transcribe-2 failed; using configured fallback')
    }
  }

  // Gladia does code-switching and diarization in a single pass and accepts up
  // to 500MB, so it needs neither compression nor a second engine.
  if (GLADIA_API_KEY) {
    return transcribeWithGladia(audioBuffer, mimeType, language)
  }

  // Compress for Groq if over 24MB
  let groqBuffer = audioBuffer
  let groqMime = mimeType
  if (audioBuffer.length > 24 * 1024 * 1024) {
    logger.info({ originalBytes: audioBuffer.length }, 'compressing audio for Groq')
    const compressed = await compressAudio(audioBuffer, mimeType)
    groqBuffer = compressed.buffer
    groqMime = compressed.mimeType
    logger.info({ compressedBytes: groqBuffer.length }, 'compression complete')
  }

  logger.info({ bytes: audioBuffer.length, mimeType }, 'starting hybrid transcription (Groq + Deepgram)')

  // Both engines in parallel — Groq for text, Deepgram for speaker turns
  const [groqResult, turns] = await Promise.all([
    transcribeWithGroq(groqBuffer, groqMime),
    getSpeakerTurns(audioBuffer, mimeType),
  ])

  const groqWords: any[] = groqResult.words ?? []
  const uniqueSpeakers = new Set(turns.map((t) => t.speaker)).size
  logger.info(
    { groqWords: groqWords.length, turns: turns.length, speakers: uniqueSpeakers },
    'both engines done'
  )

  let transcriptText: string
  if (uniqueSpeakers > 1 && turns.length) {
    const aligned = smoothSpeakers(alignSpeakers(groqWords, turns))
    const finalTurns = runsOf(aligned).length
    logger.info({ rawTurns: turns.length, finalTurns }, 'speaker smoothing complete')
    transcriptText = formatAligned(aligned)
  } else {
    transcriptText = groqResult.text ?? ''
  }

  return {
    transcriptText,
    language: groqResult.language,
    durationMs: Date.now() - start,
  }
}
