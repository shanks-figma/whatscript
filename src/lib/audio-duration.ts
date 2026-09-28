import { execFile } from 'child_process'
import { promisify } from 'util'
import { writeFile, unlink } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

const execFileAsync = promisify(execFile)

// Probes the raw bytes rather than trusting mimeType/extension — WhatsApp voice
// notes and forwarded files don't always carry a reliable one.
export async function getAudioDurationSeconds(buffer: Buffer): Promise<number> {
  const tmpPath = join(tmpdir(), `probe-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  await writeFile(tmpPath, buffer)
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      tmpPath,
    ])
    const seconds = parseFloat(stdout.trim())
    return Number.isFinite(seconds) ? seconds : 0
  } finally {
    await unlink(tmpPath).catch(() => {})
  }
}
