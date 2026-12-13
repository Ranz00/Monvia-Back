import express, { type NextFunction, type Request, type Response } from 'express'
import { HttpError } from '../../src/errors.js'
import { authRouter } from '../../src/routes/auth.js'
import { ratesRouter } from '../../src/routes/rates.js'
import { walletRouter } from '../../src/routes/wallet.js'

export function createTestApp() {
  const app = express()
  app.use(express.json())

  app.use('/api/auth', authRouter)
  app.use('/api', ratesRouter)
  app.use('/api', walletRouter)

  app.use((_req, res) => {
    res.status(404).json({ error: 'Ruta no encontrada' })
  })

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message })
      return
    }
    res.status(500).json({ error: 'Error interno del servidor' })
  })

  return app
}