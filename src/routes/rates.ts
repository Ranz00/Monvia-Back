import { Router } from 'express'
import { pool } from '../db/pool.js'
import { HttpError } from '../errors.js'
import { getRate, getRates } from '../services/rates.js'

// rutas públicas: monedas y cotizaciones (no hace falta estar logueado)
export const ratesRouter = Router()

async function currencyCodes() {
  const { rows } = await pool.query('SELECT code FROM currencies ORDER BY code')
  return rows.map((r) => r.code as string)
}

// GET /api/currencies
ratesRouter.get('/currencies', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT code, name, type, decimals FROM currencies
     ORDER BY type DESC, code = 'USD' DESC, code`,
  )
  res.json(rows)
})

// GET /api/rates?base=USD  ->  { base, date, rates: { EUR: 0.92, ... } }
ratesRouter.get('/rates', async (req, res) => {
  const codes = await currencyCodes()
  const base = String(req.query.base ?? 'USD').toUpperCase()
  if (!codes.includes(base)) throw new HttpError(400, 'Moneda no válida')

  try {
    res.json(await getRates(base, codes.filter((c) => c !== base)))
  } catch {
    throw new HttpError(503, 'No se pudieron obtener las cotizaciones')
  }
})

// GET /api/rates/USD/EUR  ->  { date, base, quote, rate }
// la usa el front para mostrar la vista previa del intercambio
ratesRouter.get('/rates/:from/:to', async (req, res) => {
  const codes = await currencyCodes()
  const from = req.params.from.toUpperCase()
  const to = req.params.to.toUpperCase()
  if (!codes.includes(from) || !codes.includes(to) || from === to) {
    throw new HttpError(400, 'Par de monedas no válido')
  }

  try {
    res.json(await getRate(from, to))
  } catch {
    throw new HttpError(503, 'No se pudo obtener la cotización')
  }
})
