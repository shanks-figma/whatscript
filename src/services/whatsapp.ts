import axios from 'axios'
import FormData from 'form-data'
import { Document, Packer, Paragraph, TextRun } from 'docx'
import logger from '../lib/logger'
import type { MeetingNotes } from './notes'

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

/** Build a .docx Buffer from transcript text, rendering *Speaker N:* labels as bold */
async function buildDocxBuffer(content: string): Promise<Buffer> {
  const paragraphs: Paragraph[] = []

  for (const block of content.split('\n\n')) {
    const trimmed = block.trim()
    if (!trimmed) continue

    // Match *Speaker N:* prefix produced by formatDiarizedTranscript
    const match = trimmed.match(/^\*(.+?):\*\s+([\s\S]*)$/)
    if (match) {
      paragraphs.push(
        new Paragraph({
          children: [
            new TextRun({ text: match[1] + ': ', bold: true }),
            new TextRun(match[2]),
          ],
          spacing: { after: 160 },
        })
      )
    } else {
      paragraphs.push(
        new Paragraph({
          children: [new TextRun(trimmed)],
          spacing: { after: 160 },
        })
      )
    }
  }

  const doc = new Document({ sections: [{ children: paragraphs }] })
  return Packer.toBuffer(doc)
}

/** Upload a .docx file to WhatsApp media and return the media ID */
async function uploadDocxDocument(content: string, filename: string): Promise<string> {
  const docxBuffer = await buildDocxBuffer(content)

  const form = new FormData()
  form.append('messaging_product', 'whatsapp')
  form.append('type', 'document')
  form.append('file', docxBuffer, {
    filename,
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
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

  // Long transcript — upload as .docx document
  try {
    const filename = `transcript-${Date.now()}.docx`
    const mediaId = await uploadDocxDocument(transcript, filename)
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

export async function sendSummaryPrompt(to: string, sessionId: string): Promise<string> {
  const res = await axios.post(
    `${WA_API_URL}/${PHONE_NUMBER_ID}/messages`,
    {
      messaging_product: 'whatsapp',
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: 'Want AI meeting notes with key points, action items, and decisions?' },
        action: {
          buttons: [
            {
              type: 'reply',
              reply: { id: `summary:${sessionId}`, title: 'Create AI summary' },
            },
          ],
        },
      },
    },
    { headers: { Authorization: `Bearer ${ACCESS_TOKEN}`, 'Content-Type': 'application/json' } }
  )
  const messageId = res.data.messages?.[0]?.id ?? ''
  logger.info({ to, messageId, sessionId }, 'summary prompt sent')
  return messageId
}

export function formatMeetingNotes(notes: MeetingNotes): string {
  const sections = [
    ['AI Meeting Summary', notes.summary],
    ['Key points', notes.keyPoints.map((item) => `• ${item}`).join('\n')],
    ['Action items', notes.actionItems.map((item) => `• ${item}`).join('\n')],
    ['Decisions', notes.decisions.map((item) => `• ${item}`).join('\n')],
  ]

  return sections
    .filter(([, content]) => content)
    .map(([title, content]) => `*${title}*\n${content}`)
    .join('\n\n')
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
