import { useState } from 'react'
import type { ResultData } from '../types'

const SPEAKER_COLORS = [
  { bg: 'bg-violet-100', text: 'text-violet-700', dot: 'bg-violet-500' },
  { bg: 'bg-blue-100', text: 'text-blue-700', dot: 'bg-blue-500' },
  { bg: 'bg-emerald-100', text: 'text-emerald-700', dot: 'bg-emerald-500' },
  { bg: 'bg-orange-100', text: 'text-orange-700', dot: 'bg-orange-500' },
  { bg: 'bg-pink-100', text: 'text-pink-700', dot: 'bg-pink-500' },
]

const SPEAKER_REGEX = /^\*Speaker (\d+):\*\s+([\s\S]*)$/

interface TranscriptSegment {
  speaker: number | null
  text: string
}

function parseTranscript(raw: string): TranscriptSegment[] {
  return raw
    .split('\n\n')
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const match = block.match(SPEAKER_REGEX)
      if (match) return { speaker: parseInt(match[1], 10), text: match[2] }
      return { speaker: null, text: block }
    })
}

function formatDuration(ms?: number): string {
  if (!ms) return ''
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  return `${Math.floor(s / 60)}m ${s % 60}s`
}

interface NoteCardProps {
  icon: React.ReactNode
  title: string
  children: React.ReactNode
}

function NoteCard({ icon, title, children }: NoteCardProps) {
  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
      <div className="flex items-center gap-2 mb-3">
        <span className="text-gray-400">{icon}</span>
        <h3 className="font-semibold text-gray-800 text-sm uppercase tracking-wide">{title}</h3>
      </div>
      {children}
    </div>
  )
}

interface Props {
  data: ResultData
  onReset: () => void
}

export default function ResultsView({ data, onReset }: Props) {
  const [copied, setCopied] = useState(false)
  const [activeTab, setActiveTab] = useState<'notes' | 'transcript'>('notes')

  const segments = parseTranscript(data.transcriptText)
  const { notes } = data

  function copyTranscript() {
    navigator.clipboard.writeText(data.transcriptText)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  function downloadTranscript() {
    const blob = new Blob([data.transcriptText], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = data.filename.replace(/\.[^.]+$/, '') + '-transcript.txt'
    a.click()
    URL.revokeObjectURL(url)
  }

  const NotesPanel = (
    <div className="space-y-4">
      {notes ? (
        <>
          {/* Summary */}
          <NoteCard
            icon={<svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25zM6.75 12h.008v.008H6.75V12zm0 3h.008v.008H6.75V15zm0 3h.008v.008H6.75V18z" /></svg>}
            title="Summary"
          >
            <p className="text-gray-700 text-sm leading-relaxed">{notes.summary}</p>
          </NoteCard>

          {/* Key Points */}
          {notes.keyPoints.length > 0 && (
            <NoteCard
              icon={<svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 12h.007v.008H3.75V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm-.375 5.25h.007v.008H3.75v-.008zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" /></svg>}
              title="Key Points"
            >
              <ul className="space-y-2">
                {notes.keyPoints.map((pt, i) => (
                  <li key={i} className="flex gap-2.5 text-sm text-gray-700">
                    <span className="mt-1.5 w-1.5 h-1.5 bg-violet-400 rounded-full flex-shrink-0" />
                    {pt}
                  </li>
                ))}
              </ul>
            </NoteCard>
          )}

          {/* Action Items */}
          {notes.actionItems.length > 0 && (
            <NoteCard
              icon={<svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>}
              title="Action Items"
            >
              <ul className="space-y-2">
                {notes.actionItems.map((item, i) => (
                  <li key={i} className="flex gap-2.5 text-sm text-gray-700">
                    <svg className="w-4 h-4 mt-0.5 text-emerald-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                    </svg>
                    {item}
                  </li>
                ))}
              </ul>
            </NoteCard>
          )}

          {/* Decisions */}
          {notes.decisions.length > 0 && (
            <NoteCard
              icon={<svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M11.48 3.499a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61l-4.725-2.885a.563.563 0 00-.586 0L6.982 20.54a.562.562 0 01-.84-.61l1.285-5.386a.562.562 0 00-.182-.557l-4.204-3.602a.562.562 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345L11.48 3.5z" /></svg>}
              title="Decisions"
            >
              <ul className="space-y-2">
                {notes.decisions.map((d, i) => (
                  <li key={i} className="flex gap-2.5 text-sm text-gray-700">
                    <span className="mt-1.5 w-1.5 h-1.5 bg-amber-400 rounded-full flex-shrink-0" />
                    {d}
                  </li>
                ))}
              </ul>
            </NoteCard>
          )}
        </>
      ) : (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 text-center text-gray-400">
          <svg className="w-8 h-8 mx-auto mb-2 opacity-40" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9 5.25h.008v.008H12v-.008z" />
          </svg>
          <p className="text-sm">AI notes unavailable right now.</p>
        </div>
      )}
    </div>
  )

  const TranscriptPanel = (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-semibold text-gray-700 text-sm uppercase tracking-wide">Full Transcript</h3>
        <div className="flex gap-2">
          <button
            onClick={copyTranscript}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-600 bg-white border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors"
          >
            {copied ? (
              <>
                <svg className="w-3.5 h-3.5 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>
                Copied
              </>
            ) : (
              <>
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 01-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 011.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 00-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 01-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 00-3.375-3.375h-1.5a1.125 1.125 0 01-1.125-1.125v-1.5a3.375 3.375 0 00-3.375-3.375H9.75" /></svg>
                Copy
              </>
            )}
          </button>
          <button
            onClick={downloadTranscript}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-600 bg-white border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" /></svg>
            Download
          </button>
        </div>
      </div>

      <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
        {segments.map((seg, i) => {
          const colorIdx = seg.speaker !== null ? (seg.speaker - 1) % SPEAKER_COLORS.length : 0
          const color = SPEAKER_COLORS[colorIdx]

          return (
            <div key={i} className="bg-white rounded-xl border border-gray-100 shadow-sm p-4">
              {seg.speaker !== null && (
                <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold mb-2 ${color.bg} ${color.text}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${color.dot}`} />
                  Speaker {seg.speaker}
                </div>
              )}
              <p className="text-gray-800 text-sm leading-relaxed">{seg.text}</p>
            </div>
          )
        })}
      </div>
    </div>
  )

  return (
    <div>
      {/* Top bar */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h2 className="text-xl font-bold text-gray-900 truncate max-w-md">{data.filename}</h2>
          <p className="text-gray-400 text-sm mt-0.5 flex items-center gap-3">
            {data.durationMs && <span>Processed in {formatDuration(data.durationMs)}</span>}
            {notes && <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 bg-emerald-400 rounded-full" /> AI notes ready</span>}
          </p>
        </div>
        <button
          onClick={onReset}
          className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-colors shadow-sm"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
          </svg>
          New recording
        </button>
      </div>

      {/* Mobile tabs */}
      <div className="lg:hidden flex gap-1 mb-6 bg-gray-100 rounded-xl p-1">
        <button
          onClick={() => setActiveTab('notes')}
          className={`flex-1 py-2 text-sm font-medium rounded-lg transition-all ${activeTab === 'notes' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500'}`}
        >
          AI Notes
        </button>
        <button
          onClick={() => setActiveTab('transcript')}
          className={`flex-1 py-2 text-sm font-medium rounded-lg transition-all ${activeTab === 'transcript' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500'}`}
        >
          Transcript
        </button>
      </div>

      {/* Desktop: side-by-side | Mobile: tabs */}
      <div className="hidden lg:grid lg:grid-cols-5 gap-6">
        <div className="col-span-2">{NotesPanel}</div>
        <div className="col-span-3">{TranscriptPanel}</div>
      </div>
      <div className="lg:hidden">
        {activeTab === 'notes' ? NotesPanel : TranscriptPanel}
      </div>
    </div>
  )
}
