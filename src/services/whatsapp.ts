import axios from 'axios'
import FormData from 'form-data'
import logger from '../lib/logger'

const WA_API_URL = 'https://graph.facebook.com/v19.0'
const ACCESS_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN!
const PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID!

// Transcripts longer than this get sent as a .txt document instead of text messages
const DOC_THRESHOLD = 4000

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

export async function markAsRead(messageId: string): Promise<void> {
  try {
    await axios.post(
      `${WA_API_URL}/${PHONE_NUMBER_ID}/messages`,
      { messaging_product: 'whatsapp', status: 'read', message_id: messageId },
      { headers: { Authorization: `Bearer ${ACCESS_TOKEN}`, 'Content-Type': 'application/json' } }
    )
  } catch (err: any) {
    logger.warn({ err: err.message }, 'failed to mark message as read')
  }
}

export async function sendReaction(to: string, messageId: string, emoji: string): Promise<void> {
  try {
    await axios.post(
      `${WA_API_URL}/${PHONE_NUMBER_ID}/messages`,
      {
        messaging_product: 'whatsapp',
        to,
        type: 'reaction',
        reaction: { message_id: messageId, emoji },
      },
      { headers: { Authorization: `Bearer ${ACCESS_TOKEN}`, 'Content-Type': 'application/json' } }
    )
  } catch (err: any) {
    logger.warn({ err: err.message }, 'failed to send reaction')
  }
}

/** Upload a text file to WhatsApp media and return the media ID */
async function uploadTextDocument(content: string, filename: string): Promise<string> {
  const form = new FormData()
  form.append('messaging_product', 'whatsapp')
  form.append('type', 'document')
  form.append('file', Buffer.from(content, 'utf-8'), {
    filename,
    contentType: 'text/plain',
  })

  const res = await axios.post(`${WA_API_URL}/${PHONE_NUMBER_ID}/media`, form, {
    headers: { ...form.getHeaders(), Authorization: `Bearer ${ACCESS_TOKEN}` },
  })
  return res.data.id
}

/** Send a pre-uploaded document by media ID */
async function sendDocumentMessage(to: string, mediaId: string, filename: string, caption: string): Promise<string> {
  const res = await axios.post(
    `${WA_API_URL}/${PHONE_NUMBER_ID}/messages`,
    {
      messaging_product: 'whatsapp',
      to,
      type: 'document',
      document: { id: mediaId, filename, caption },
    },
    { headers: { Authorization: `Bearer ${ACCESS_TOKEN}`, 'Content-Type': 'application/json' } }
  )
  const messageId = res.data.messages?.[0]?.id ?? ''
  logger.info({ to, messageId, filename }, 'document sent')
  return messageId
}

export async function sendTranscript(to: string, transcript: string): Promise<string> {
  // Short transcript — send as plain text
  if (transcript.length <= DOC_THRESHOLD) {
    return sendTextMessage(to, `Here's your transcript:\n\n${transcript}`)
  }

  // Long transcript — upload as .txt document
  try {
    const filename = `transcript-${Date.now()}.txt`
    const mediaId = await uploadTextDocument(transcript, filename)
    return sendDocumentMessage(to, mediaId, filename, '📄 Your transcript')
  } catch (err: any) {
    logger.warn({ err: err.message }, 'document upload failed, falling back to chunked text')
    // Fallback: split at sentence boundaries
    const chunks = chunkAtSentences(transcript, DOC_THRESHOLD)
    let lastId = ''
    for (const chunk of chunks) {
      lastId = await sendTextMessage(to, chunk)
    }
    return lastId
  }
}

export async function sendTextMessage(to: string, text: string): Promise<string> {
  const chunks = chunkAtSentences(text, 4000)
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

/** Split text at sentence boundaries (.  !  ?) near maxLen, never mid-sentence */
function chunkAtSentences(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text]

  const chunks: string[] = []
  let remaining = text

  while (remaining.length > maxLen) {
    // Look for the last sentence-ending punctuation before maxLen
    const slice = remaining.slice(0, maxLen)
    const lastBreak = Math.max(
      slice.lastIndexOf('. '),
      slice.lastIndexOf('! '),
      slice.lastIndexOf('? '),
      slice.lastIndexOf('.\n'),
    )

    const splitAt = lastBreak > 0 ? lastBreak + 1 : maxLen
    chunks.push(remaining.slice(0, splitAt).trim())
    remaining = remaining.slice(splitAt).trim()
  }

  if (remaining.length > 0) chunks.push(remaining)
  return chunks
}
