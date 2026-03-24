import axios from 'axios'
import logger from '../lib/logger'

const WA_API_URL = 'https://graph.facebook.com/v19.0'
const ACCESS_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN!
const PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID!

export async function getMediaUrl(mediaId: string): Promise<{ url: string; mimeType: string }> {
  const res = await axios.get(`${WA_API_URL}/${mediaId}`, {
    headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
  })
  return { url: res.data.url, mimeType: res.data.mime_type }
}

export async function downloadMedia(mediaUrl: string): Promise<Buffer> {
  const res = await axios.get(mediaUrl, {
    headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
    responseType: 'arraybuffer',
  })
  return Buffer.from(res.data)
}

export async function sendTextMessage(to: string, text: string): Promise<string> {
  // Split messages longer than 4096 chars
  const chunks = chunkText(text, 4000)
  let lastMessageId = ''

  for (const chunk of chunks) {
    const res = await axios.post(
      `${WA_API_URL}/${PHONE_NUMBER_ID}/messages`,
      {
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body: chunk },
      },
      { headers: { Authorization: `Bearer ${ACCESS_TOKEN}`, 'Content-Type': 'application/json' } }
    )
    lastMessageId = res.data.messages?.[0]?.id ?? ''
    logger.info({ to, messageId: lastMessageId }, 'outbound message sent')
  }

  return lastMessageId
}

function chunkText(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text]
  const chunks: string[] = []
  for (let i = 0; i < text.length; i += maxLen) {
    chunks.push(text.slice(i, i + maxLen))
  }
  return chunks
}
