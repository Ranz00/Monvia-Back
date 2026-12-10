import 'dotenv/config'
import express, { type NextFunction, type Request, type Response } from 'express'
import cors from 'cors'
import { pool } from './db/pool.js'
import { HttpError } from './errors.js'
import { authRouter } from './routes/auth.js'
import { ratesRouter } from './routes/rates.js'
import { walletRouter } from './routes/wallet.js'

// sin secreto no se pueden firmar los tokens: mejor fallar al arrancar
if (!process.env.JWT_SECRET) {
  console.error('Falta JWT_SECRET en el archivo .env (mira .env.example)')
  process.exit(1)
}

const app = express()
app.use(cors({ origin: process.env.CORS_ORIGIN ?? 'http://localhost:5173' }))
app.use(express.json())

// si responde la hora, la conexión a PostgreSQL funciona
app.get('/api/health', async (_req, res) => {
  const { rows } = await pool.query('select now() as hora')
  res.json({ status: 'ok', db: rows[0].hora })
})

app.use('/api/auth', authRouter)
app.use('/api', ratesRouter)
app.use('/api', walletRouter)

app.use((_req, res) => {
  res.status(404).json({ error: 'Ruta no encontrada' })
})

// Express 5 manda acá los errores de las rutas async.
// Los HttpError se muestran tal cual; el resto se loguea y sale como 500.
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message })
    return
  }
  // JSON mal formado en el body
  if ((err as { type?: string }).type === 'entity.parse.failed') {
    res.status(400).json({ error: 'El cuerpo no es un JSON válido' })
    return
  }
  console.error(err)
  res.status(500).json({ error: 'Error interno del servidor' })
})

const port = Number(process.env.PORT) || 3000
// en Express 5 el error (ej: puerto ocupado) llega al callback
app.listen(port, '0.0.0.0', (err) => {
  if (err) {
    console.error(`No se pudo iniciar la API en el puerto ${port}:`, err.message)
    process.exit(1)
  }
  console.log(`API en puerto ${port}`)
})
