import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import { pool } from './db/pool.js'
import registerRoutes from './routes/register.routes.js'

const app = express()
app.use(cors({ origin: process.env.CORS_ORIGIN ?? 'http://localhost:5173' }))
app.use(express.json())

// si responde la hora, la conexión a PostgreSQL funciona correctamente
app.get('/api/health', async (_req, res) => {
  const { rows } = await pool.query('select now() as hora')
  res.json({ status: 'ok', db: rows[0].hora })
})

app.use('/api', registerRoutes)

const port = Number(process.env.PORT) || 3000
app.listen(port, '0.0.0.0', () => console.log(`API en puerto ${port}`))