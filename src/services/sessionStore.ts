import path from 'path'
import fs from 'fs'
import { db, AUDIO_DIR } from '../lib/db'
import type { MeetingNotes } from './notes'

export interface Session {
  id: string
  phone_number: string | null
  filename: string
  created_at: string
  mime_type: string | null
  file_size: number | null
  audio_file: string | null
  transcript: string | null
  notes: MeetingNotes | null
  duration_ms: number | null
}

export function createSession(params: {
  phoneNumber?: string
  filename: string
  mimeType: string
  audioBuffer: Buffer
  transcript: string
  notes: MeetingNotes | null
  durationMs?: number
}): Session {
  const id = crypto.randomUUID()
  const ext = params.filename.split('.').pop() ?? 'bin'
  const audioFile = `${id}.${ext}`

  // Write audio to disk
  fs.writeFileSync(path.join(AUDIO_DIR, audioFile), params.audioBuffer)

  const stmt = db.prepare(`
    INSERT INTO sessions (id, phone_number, filename, mime_type, file_size, audio_file, transcript, notes, duration_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  stmt.run(
    id,
    params.phoneNumber ?? null,
    params.filename,
    params.mimeType,
    params.audioBuffer.length,
    audioFile,
    params.transcript,
    params.notes ? JSON.stringify(params.notes) : null,
    params.durationMs ?? null
  )

  return getSession(id)!
}

export function getSessionForPhone(id: string, phoneNumber: string): Session | null {
  const row = db
    .prepare('SELECT * FROM sessions WHERE id = ? AND phone_number = ?')
    .get(id, phoneNumber) as any
  return row ? { ...row, notes: row.notes ? JSON.parse(row.notes) : null } : null
}

export function saveSessionNotes(id: string, notes: MeetingNotes): void {
  db.prepare('UPDATE sessions SET notes = ? WHERE id = ?').run(JSON.stringify(notes), id)
}

export function listSessions(): Omit<Session, 'transcript'>[] {
  const rows = db.prepare(`
    SELECT id, filename, created_at, mime_type, file_size, audio_file, notes, duration_ms
    FROM sessions ORDER BY created_at DESC LIMIT 100
  `).all() as any[]

  return rows.map((r) => ({
    ...r,
    notes: r.notes ? JSON.parse(r.notes) : null,
  }))
}

export function getSession(id: string): Session | null {
  const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as any
  if (!row) return null
  return { ...row, notes: row.notes ? JSON.parse(row.notes) : null }
}

export function getAudioPath(audioFile: string): string {
  return path.join(AUDIO_DIR, audioFile)
}

export function deleteSession(id: string): void {
  const session = getSession(id)
  if (!session) return

  if (session.audio_file) {
    const filePath = path.join(AUDIO_DIR, session.audio_file)
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
  }

  db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
}
