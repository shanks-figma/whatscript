import { useEffect, useState } from 'react'

const STEPS = [
  { label: 'Uploading file', sublabel: 'Sending to server…', delay: 0 },
  { label: 'Transcribing audio', sublabel: 'Deepgram is processing your recording…', delay: 1800 },
  { label: 'Generating AI notes', sublabel: 'Claude is summarising the meeting…', delay: 5500 },
]

export default function ProcessingView() {
  const [activeStep, setActiveStep] = useState(0)

  useEffect(() => {
    const timers = STEPS.slice(1).map((step, i) =>
      setTimeout(() => setActiveStep(i + 1), step.delay)
    )
    return () => timers.forEach(clearTimeout)
  }, [])

  return (
    <div className="max-w-md mx-auto mt-16 text-center">
      {/* Spinner */}
      <div className="flex justify-center mb-8">
        <div className="relative w-20 h-20">
          <div className="absolute inset-0 rounded-full border-4 border-violet-100" />
          <div className="absolute inset-0 rounded-full border-4 border-violet-600 border-t-transparent animate-spin" />
          <div className="absolute inset-0 flex items-center justify-center">
            <svg className="w-8 h-8 text-violet-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
            </svg>
          </div>
        </div>
      </div>

      <h2 className="text-2xl font-bold text-gray-900 mb-2">Processing your recording</h2>
      <p className="text-gray-500 mb-10">This usually takes 10–30 seconds depending on length.</p>

      {/* Steps */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm divide-y divide-gray-50">
        {STEPS.map((step, i) => {
          const isDone = i < activeStep
          const isActive = i === activeStep

          return (
            <div key={i} className="flex items-center gap-4 px-6 py-4">
              {/* Icon */}
              <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 transition-all duration-500
                ${isDone ? 'bg-emerald-100' : isActive ? 'bg-violet-100' : 'bg-gray-100'}`}>
                {isDone ? (
                  <svg className="w-4 h-4 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                  </svg>
                ) : isActive ? (
                  <div className="w-3 h-3 bg-violet-600 rounded-full animate-pulse" />
                ) : (
                  <div className="w-2.5 h-2.5 bg-gray-300 rounded-full" />
                )}
              </div>

              {/* Text */}
              <div className="text-left">
                <p className={`font-medium text-sm transition-colors duration-300
                  ${isDone ? 'text-emerald-700' : isActive ? 'text-violet-700' : 'text-gray-400'}`}>
                  {step.label}
                </p>
                {isActive && (
                  <p className="text-xs text-gray-400 mt-0.5 animate-pulse">{step.sublabel}</p>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
