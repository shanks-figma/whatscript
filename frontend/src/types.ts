export interface MeetingNotes {
  summary: string
  keyPoints: string[]
  actionItems: string[]
  decisions: string[]
}

export interface TranscribeResponse {
  messageId: string
  sessionId?: string
  transcriptText: string
  language?: string
  confidence?: number
  durationMs?: number
  notes: MeetingNotes | null
}

export interface ResultData {
  sessionId?: string
  transcriptText: string
  notes: MeetingNotes | null
  durationMs?: number
  filename: string
}

export interface ApiSession {
  id: string
  filename: string
  created_at: string
  mime_type: string | null
  file_size: number | null
  notes: MeetingNotes | null
  duration_ms: number | null
  audio_file: string | null
}
