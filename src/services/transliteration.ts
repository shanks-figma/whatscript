import axios from 'axios'
import logger from '../lib/logger'

const TRANSLITERATE_URL = 'https://api.cognitive.microsofttranslator.com/transliterate?api-version=3.0&language=hi&fromScript=Deva&toScript=Latn'
const TRANSLATOR_KEY = process.env.AZURE_TRANSLATOR_KEY ?? process.env.AZURE_SPEECH_KEY
const TRANSLATOR_REGION = process.env.AZURE_TRANSLATOR_REGION ?? 'centralindia'
const DEVANAGARI = /[\u0900-\u097f]/
const MAX_CHARS_PER_ITEM = 1000
const MAX_ITEMS_PER_REQUEST = 10

function splitForTranslator(text: string): string[] {
  const chunks: string[] = []
  let cursor = 0

  while (cursor < text.length) {
    let end = Math.min(cursor + MAX_CHARS_PER_ITEM, text.length)
    if (end < text.length) {
      const newline = text.lastIndexOf('\n', end)
      const space = text.lastIndexOf(' ', end)
      const boundary = Math.max(newline, space)
      if (boundary > cursor) end = boundary + 1
    }
    chunks.push(text.slice(cursor, end))
    cursor = end
  }

  return chunks
}

/** Convert Hindi Devanagari to Latin script without translating or rewriting content. */
export async function transliterateHindiToLatin(text: string): Promise<string> {
  if (!DEVANAGARI.test(text) || !TRANSLATOR_KEY) return text

  try {
    const chunks = splitForTranslator(text)
    const output: string[] = []

    for (let i = 0; i < chunks.length; i += MAX_ITEMS_PER_REQUEST) {
      const batch = chunks.slice(i, i + MAX_ITEMS_PER_REQUEST)
      const response = await axios.post(
        TRANSLITERATE_URL,
        batch.map((Text) => ({ Text })),
        {
          headers: {
            'Content-Type': 'application/json',
            'Ocp-Apim-Subscription-Key': TRANSLATOR_KEY,
            'Ocp-Apim-Subscription-Region': TRANSLATOR_REGION,
          },
          timeout: 30000,
        }
      )
      output.push(...response.data.map((item: { text?: string }, index: number) => item.text ?? batch[index]))
    }

    return output.join('')
  } catch (err: any) {
    // Transcription remains useful even when the optional script conversion is unavailable.
    logger.warn({ err: err.message }, 'Hindi transliteration failed; returning original transcript')
    return text
  }
}
