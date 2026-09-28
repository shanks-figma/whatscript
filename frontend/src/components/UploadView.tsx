import { useRef, useState, useEffect } from 'react'
import type { DragEvent, ChangeEvent } from 'react'
import type { ResultData, ApiSession } from '../types'

const ACCEPTED_TYPES = ['audio/', 'video/']

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  const diffMs = now.getTime() - d.getTime()
  const diffDays = Math.floor(diffMs / 86400000)
  if (diffDays === 0) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 7) return `${diffDays} days ago`
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

function isAudioOrVideo(file: File): boolean {
  return ACCEPTED_TYPES.some((t) => file.type.startsWith(t))
}

const LANGUAGES = [
  { code: '', label: 'Auto-detect' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ta', label: 'Tamil' },
  { code: 'te', label: 'Telugu' },
  { code: 'kn', label: 'Kannada' },
  { code: 'ml', label: 'Malayalam' },
  { code: 'mr', label: 'Marathi' },
  { code: 'bn', label: 'Bengali' },
  { code: 'gu', label: 'Gujarati' },
  { code: 'pa', label: 'Punjabi' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ar', label: 'Arabic' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'ru', label: 'Russian' },
  { code: 'tr', label: 'Turkish' },
  { code: 'id', label: 'Indonesian' },
]

interface Props {
  onUpload: (file: File, language?: string) => void
  onOpenSession: (data: ResultData) => void
  error: string | null
}

export default function UploadView({ onUpload, onOpenSession, error }: Props) {
  const [dragging, setDragging] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [language, setLanguage] = useState('')
  const [sessions, setSessions] = useState<ApiSession[]>([])
  const [loadingSession, setLoadingSession] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    fetch('/sessions')
      .then((r) => r.json())
      .then(setSessions)
      .catch(() => {})
  }, [])

  function validateAndSet(file: File) {
    if (!isAudioOrVideo(file)) {
      setFileError('Please upload an audio or video file (MP3, MP4, M4A, WAV, etc.)')
      setSelectedFile(null)
      return
    }

    setFileError(null)
    setSelectedFile(file)
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) validateAndSet(file)
  }

  function onFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (file) validateAndSet(file)
  }

  async function openSession(session: ApiSession) {
    setLoadingSession(session.id)
    try {
      const res = await fetch(`/sessions/${session.id}`)
      const full = await res.json()
      onOpenSession({
        sessionId: full.id,
        transcriptText: full.transcript,
        notes: full.notes,
        durationMs: full.duration_ms ?? undefined,
        filename: full.filename,
      })
    } catch {}
    setLoadingSession(null)
  }

  async function handleDelete(e: React.MouseEvent, id: string) {
    e.stopPropagation()
    await fetch(`/sessions/${id}`, { method: 'DELETE' })
    setSessions((prev) => prev.filter((s) => s.id !== id))
  }

  const displayError = fileError || error

  return (
    <div className="max-w-2xl mx-auto">
      <div className="text-center mb-10">
        <h1 className="text-4xl font-bold text-gray-900 tracking-tight mb-3">Turn recordings into notes</h1>
        <p className="text-gray-500 text-lg">Upload any meeting recording. Get a transcript and AI-powered notes in seconds.</p>
      </div>

      {/* Drop zone */}
      <div
        className={`relative rounded-2xl border-2 border-dashed transition-all cursor-pointer
          ${dragging ? 'border-violet-400 bg-violet-50 scale-[1.01]' : 'border-gray-200 bg-white hover:border-violet-300 hover:bg-violet-50/30'}
          ${selectedFile ? 'border-violet-400 bg-violet-50' : ''}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <div className="p-12 flex flex-col items-center gap-4">
          {selectedFile ? (
            <>
              <div className="w-14 h-14 bg-violet-100 rounded-2xl flex items-center justify-center">
                <svg className="w-7 h-7 text-violet-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
                </svg>
              </div>
              <div className="text-center">
                <p className="font-semibold text-gray-900 text-lg">{selectedFile.name}</p>
                <p className="text-gray-500 text-sm mt-1">{formatBytes(selectedFile.size)}</p>
              </div>
              <button onClick={(e) => { e.stopPropagation(); setSelectedFile(null); if (inputRef.current) inputRef.current.value = '' }} className="text-sm text-violet-600 hover:text-violet-700 underline">
                Choose a different file
              </button>
            </>
          ) : (
            <>
              <div className={`w-14 h-14 rounded-2xl flex items-center justify-center transition-colors ${dragging ? 'bg-violet-200' : 'bg-gray-100'}`}>
                <svg className={`w-7 h-7 transition-colors ${dragging ? 'text-violet-600' : 'text-gray-400'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
                </svg>
              </div>
              <div className="text-center">
                <p className="font-semibold text-gray-700 text-lg">Drop your recording here</p>
                <p className="text-gray-400 text-sm mt-1">or click to browse</p>
              </div>
              <div className="flex gap-2 flex-wrap justify-center">
                {['MP3', 'MP4', 'M4A', 'WAV', 'OGG', 'WEBM'].map((fmt) => (
                  <span key={fmt} className="px-2.5 py-1 bg-gray-100 text-gray-500 text-xs font-medium rounded-full">{fmt}</span>
                ))}
              </div>
              <p className="text-gray-400 text-xs">MP3, MP4, M4A, WAV, OGG, WEBM</p>
            </>
          )}
        </div>
        <input ref={inputRef} type="file" accept="audio/*,video/*" className="hidden" onChange={onFileChange} onClick={(e) => e.stopPropagation()} />
      </div>

      {displayError && (
        <div className="mt-4 p-4 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm flex gap-2 items-start">
          <svg className="w-4 h-4 mt-0.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
          </svg>
          {displayError}
        </div>
      )}

      {/* Language selector */}
      <div className="mt-4">
        <label className="block text-sm font-medium text-gray-600 mb-1.5">Recording language</label>
        <select
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          className="w-full px-4 py-2.5 rounded-xl border border-gray-200 bg-white text-gray-800 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400 focus:border-transparent"
        >
          {LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>{l.label}</option>
          ))}
        </select>
      </div>

      <button
        disabled={!selectedFile}
        onClick={() => selectedFile && onUpload(selectedFile, language || undefined)}
        className={`mt-4 w-full py-4 rounded-xl font-semibold text-base transition-all
          ${selectedFile ? 'bg-violet-600 text-white hover:bg-violet-700 shadow-lg shadow-violet-200' : 'bg-gray-100 text-gray-400 cursor-not-allowed'}`}
      >
        {selectedFile ? 'Transcribe & Generate Notes →' : 'Select a file to continue'}
      </button>

      <p className="text-center text-gray-400 text-sm mt-4">Works with WhatsApp voice notes too — just forward them to the bot.</p>

      {/* Sessions list */}
      {sessions.length > 0 && (
        <div className="mt-12">
          <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-4">Recent Sessions</h2>
          <div className="space-y-2">
            {sessions.map((session) => (
              <div
                key={session.id}
                onClick={() => openSession(session)}
                className="group flex items-center gap-4 bg-white rounded-xl border border-gray-100 shadow-sm px-5 py-4 cursor-pointer hover:border-violet-200 hover:shadow-md transition-all"
              >
                <div className="w-9 h-9 bg-violet-50 rounded-lg flex items-center justify-center flex-shrink-0">
                  {loadingSession === session.id ? (
                    <div className="w-4 h-4 border-2 border-violet-400 border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <svg className="w-4 h-4 text-violet-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                    </svg>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-gray-900 text-sm truncate">{session.filename}</p>
                  <p className="text-xs text-gray-400 mt-0.5">
                    {formatDate(session.created_at)}
                    {session.file_size && <span className="ml-2">· {formatBytes(session.file_size)}</span>}
                    {session.notes && <span className="ml-2 text-emerald-500">· AI notes</span>}
                  </p>
                </div>
                <button
                  onClick={(e) => handleDelete(e, session.id)}
                  className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg hover:bg-red-50 text-gray-400 hover:text-red-500 transition-all"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                  </svg>
                </button>
                <svg className="w-4 h-4 text-gray-300 group-hover:text-violet-400 transition-colors flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
                </svg>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
