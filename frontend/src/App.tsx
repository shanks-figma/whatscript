import { useState } from 'react'
import UploadView from './components/UploadView'
import ProcessingView from './components/ProcessingView'
import ResultsView from './components/ResultsView'
import type { ResultData } from './types'

type View = 'upload' | 'processing' | 'results'

export default function App() {
  const [view, setView] = useState<View>('upload')
  const [resultData, setResultData] = useState<ResultData | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleUpload(file: File, language?: string) {
    setError(null)
    setView('processing')

    const formData = new FormData()
    formData.append('audio', file)

    const url = language ? `/transcribe?language=${encodeURIComponent(language)}` : '/transcribe'

    try {
      const res = await fetch(url, {
        method: 'POST',
        body: formData,
      })

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Upload failed' }))
        throw new Error(err.error || `Server error ${res.status}`)
      }

      const data = await res.json()
      const result: ResultData = {
        sessionId: data.sessionId,
        transcriptText: data.transcriptText,
        notes: data.notes ?? null,
        durationMs: data.durationMs,
        filename: file.name,
      }

      setResultData(result)
      setView('results')
    } catch (err: any) {
      setError(err.message || 'Something went wrong. Please try again.')
      setView('upload')
    }
  }

  function openSession(data: ResultData) {
    setResultData(data)
    setView('results')
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-violet-50 via-white to-indigo-50">
      {/* Header */}
      <header className="border-b border-violet-100 bg-white/70 backdrop-blur-sm sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-6 h-14 flex items-center gap-3">
          <button
            onClick={() => setView('upload')}
            className="flex items-center gap-3 hover:opacity-80 transition-opacity"
          >
            <div className="w-7 h-7 bg-violet-600 rounded-lg flex items-center justify-center">
              <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
              </svg>
            </div>
            <span className="font-semibold text-gray-900 text-lg tracking-tight">Whatscript</span>
          </button>
          <span className="text-gray-400 text-sm ml-1">AI Meeting Notes</span>
        </div>
      </header>

      {/* Main content */}
      <main className="max-w-6xl mx-auto px-6 py-10">
        {view === 'upload' && (
          <UploadView onUpload={(file, language) => handleUpload(file, language)} onOpenSession={openSession} error={error} />
        )}
        {view === 'processing' && (
          <ProcessingView />
        )}
        {view === 'results' && resultData && (
          <ResultsView
            data={resultData}
            onReset={() => { setResultData(null); setView('upload') }}
          />
        )}
      </main>
    </div>
  )
}
