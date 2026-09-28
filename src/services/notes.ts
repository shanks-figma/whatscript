import axios from 'axios'
import logger from '../lib/logger'

export interface MeetingNotes {
  summary: string
  keyPoints: string[]
  actionItems: string[]
  decisions: string[]
}

const DEEPSEEK_API_URL = 'https://api.deepseek.com/chat/completions'
const DEEPSEEK_MODEL = 'deepseek-flash'

export async function generateMeetingNotes(transcriptText: string): Promise<MeetingNotes | null> {
  const apiKey = process.env.DEEPSEEK_API_KEY
  if (!apiKey) {
    logger.info('DEEPSEEK_API_KEY not set — skipping AI notes generation')
    return null
  }

  try {
    const prompt = `You are a meeting notes assistant. Given this meeting transcript, return a JSON object with these exact keys:
- "summary": string (2-4 sentence overview of the meeting)
- "keyPoints": string[] (main topics discussed, max 6 items)
- "actionItems": string[] (tasks or next steps, include owner if mentioned, empty array if none)
- "decisions": string[] (conclusions or decisions reached, empty array if none)

Return only valid JSON. Do not wrap it in markdown or add extra text.

TRANSCRIPT:
${transcriptText}`

    const response = await axios.post(
      DEEPSEEK_API_URL,
      {
        model: DEEPSEEK_MODEL,
        messages: [
          { role: 'system', content: 'You produce concise, accurate meeting notes in JSON.' },
          { role: 'user', content: prompt },
        ],
        response_format: { type: 'json_object' },
        max_tokens: 1200,
        temperature: 0.2,
      },
      {
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        timeout: 60000,
      }
    )

    const content = response.data?.choices?.[0]?.message?.content
    if (!content) throw new Error('DeepSeek returned no meeting notes')

    const notes: MeetingNotes = JSON.parse(content)
    return notes
  } catch (err: any) {
    logger.warn({ err: err.message }, 'AI notes generation failed — returning null')
    return null
  }
}
