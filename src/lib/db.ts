import Database, { type Database as Db } from 'better-sqlite3'
import path from 'path'
import fs from 'fs'

// /data in production (Fly volume), ./data locally
const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), 'data')
const AUDIO_DIR = path.join(DATA_DIR, 'audio')
const DB_PATH = path.join(DATA_DIR, 'whatscript.db')

// Ensure directories exist
fs.mkdirSync(AUDIO_DIR, { recursive: true })

const db: Db = new Database(DB_PATH)

// WAL mode for better concurrent read performance
db.pragma('journal_mode = WAL')

db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT PRIMARY KEY,
  phone_number TEXT,
  filename    TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    mime_type   TEXT,
    file_size   INTEGER,
    audio_file  TEXT,
    transcript  TEXT,
    notes       TEXT,
    duration_ms INTEGER
  )
`)

// Add ownership for sessions created before this column existed.
try {
  db.exec('ALTER TABLE sessions ADD COLUMN phone_number TEXT')
} catch (err: any) {
  if (!String(err.message).includes('duplicate column name')) throw err
}

// Per-phone-number transcription quota, tracked in seconds of source audio
// (not API processing time — those are unrelated numbers). The "day" column
// holds whatever period key the caller buckets by — a calendar month
// ("2026-09") for a monthly quota — the column name predates this and isn't
// worth migrating on the live volume for a rename alone.
db.exec(`
  CREATE TABLE IF NOT EXISTS usage (
    phone_number TEXT NOT NULL,
    day          TEXT NOT NULL,
    seconds_used INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (phone_number, day)
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS summary_usage (
    phone_number TEXT NOT NULL,
    month        TEXT NOT NULL,
    summaries_used INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (phone_number, month)
  )
`)

export function getUsedSeconds(phoneNumber: string, period: string): number {
  const row = db
    .prepare('SELECT seconds_used FROM usage WHERE phone_number = ? AND day = ?')
    .get(phoneNumber, period) as { seconds_used: number } | undefined
  return row?.seconds_used ?? 0
}

export function addUsage(phoneNumber: string, period: string, seconds: number): void {
  db.prepare(
    `INSERT INTO usage (phone_number, day, seconds_used) VALUES (?, ?, ?)
     ON CONFLICT(phone_number, day) DO UPDATE SET seconds_used = seconds_used + excluded.seconds_used`
  ).run(phoneNumber, period, Math.max(0, Math.round(seconds)))
}

export function getUsedSummaries(phoneNumber: string, month: string): number {
  const row = db
    .prepare('SELECT summaries_used FROM summary_usage WHERE phone_number = ? AND month = ?')
    .get(phoneNumber, month) as { summaries_used: number } | undefined
  return row?.summaries_used ?? 0
}

export function addSummaryUsage(phoneNumber: string, month: string): void {
  db.prepare(
    `INSERT INTO summary_usage (phone_number, month, summaries_used) VALUES (?, ?, 1)
     ON CONFLICT(phone_number, month) DO UPDATE SET summaries_used = summaries_used + 1`
  ).run(phoneNumber, month)
}

export { db, AUDIO_DIR }
