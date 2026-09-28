import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import fs from 'fs'
import { listSessions, getSession, getAudioPath, deleteSession } from '../services/sessionStore'
import logger from '../lib/logger'

export default async function sessionsRoutes(app: FastifyInstance) {
  /** GET /sessions */
  app.get('/sessions', async (_req: FastifyRequest, reply: FastifyReply) => {
    try {
      return reply.send(listSessions())
    } catch (err: any) {
      logger.error({ err: err.message }, 'list sessions failed')
      return reply.status(500).send({ error: err.message })
    }
  })

  /** GET /sessions/:id */
  app.get('/sessions/:id', async (req: FastifyRequest, reply: FastifyReply) => {
    const { id } = req.params as { id: string }
    try {
      const session = getSession(id)
      if (!session) return reply.status(404).send({ error: 'Session not found' })
      return reply.send(session)
    } catch (err: any) {
      return reply.status(500).send({ error: err.message })
    }
  })

  /** GET /sessions/:id/audio — stream the audio file */
  app.get('/sessions/:id/audio', async (req: FastifyRequest, reply: FastifyReply) => {
    const { id } = req.params as { id: string }
    try {
      const session = getSession(id)
      if (!session?.audio_file) return reply.status(404).send({ error: 'Audio not found' })

      const filePath = getAudioPath(session.audio_file)
      if (!fs.existsSync(filePath)) return reply.status(404).send({ error: 'Audio file missing' })

      const stat = fs.statSync(filePath)
      reply.header('Content-Type', session.mime_type ?? 'audio/mpeg')
      reply.header('Content-Length', stat.size)
      reply.header('Accept-Ranges', 'bytes')
      return reply.send(fs.createReadStream(filePath))
    } catch (err: any) {
      return reply.status(500).send({ error: err.message })
    }
  })

  /** DELETE /sessions/:id */
  app.delete('/sessions/:id', async (req: FastifyRequest, reply: FastifyReply) => {
    const { id } = req.params as { id: string }
    try {
      deleteSession(id)
      return reply.status(204).send()
    } catch (err: any) {
      return reply.status(500).send({ error: err.message })
    }
  })
}
