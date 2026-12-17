import 'dotenv/config'
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express'
import cors from 'cors'

import { pool } from './db/pool.js'
import { HttpError } from './errors.js'
import { authRouter } from './routes/auth.js'
import { ratesRouter } from './routes/rates.js'
import { walletRouter } from './routes/wallet.js'
import { goalsRouter } from './routes/goals.js'
import { alertsRouter } from './routes/alerts.js'
import { exportRouter } from './routes/export.js'

// Sin secreto no se pueden firmar los tokens.
// Es mejor fallar al arrancar.
if (!process.env.JWT_SECRET) {
  console.error('Falta JWT_SECRET en las variables de entorno')
  process.exit(1)
}

const app = express()

// ==========================================
// CORS: Desarrollo local + Producción Vercel
// ==========================================

const allowedOrigins = [
  'http://localhost:5173',
  'https://monvia-front.vercel.app',
]

app.use(
  cors({
    origin: (origin, callback) => {
      // Permitir solicitudes sin origin (health checks, herramientas, etc.)
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true)
      }

      console.error(`Origen no permitido por CORS: ${origin}`)
      return callback(new Error('Origen no permitido por CORS'))
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    credentials: true,
  }),
)

// ==========================================
// Middlewares
// ==========================================

app.use(express.json())

// ==========================================
// Health check: API + PostgreSQL
// ==========================================

app.get('/api/health', async (_req, res) => {
  const { rows } = await pool.query('SELECT NOW() AS hora')

  res.json({
    status: 'ok',
    db: rows[0].hora,
  })
})

// ==========================================
// Rutas
// ==========================================

app.use('/api/auth', authRouter)
app.use('/api', ratesRouter)
app.use('/api', walletRouter)
app.use('/api', goalsRouter)
app.use('/api', alertsRouter)
app.use('/api', exportRouter)

// ==========================================
// Ruta no encontrada
// ==========================================

app.use((_req, res) => {
  res.status(404).json({
    error: 'Ruta no encontrada',
  })
})

// ==========================================
// Manejador global de errores
// ==========================================

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({
      error: err.message,
    })
    return
  }

  // JSON mal formado en el body
  if ((err as { type?: string }).type === 'entity.parse.failed') {
    res.status(400).json({
      error: 'El cuerpo no es un JSON válido',
    })
    return
  }

  console.error('Error interno:', err)

  res.status(500).json({
    error: 'Error interno del servidor',
  })
})

// ==========================================
// Inicio del servidor
// ==========================================

const port = Number(process.env.PORT) || 3000

app.listen(port, '0.0.0.0', (err) => {
  if (err) {
    console.error(
      `No se pudo iniciar la API en el puerto ${port}:`,
      err.message,
    )
    process.exit(1)
  }

  console.log(`API en puerto ${port}`)
})
