import { Router } from 'express'
import { pool } from '../db/pool.js'
import { requireAuth } from '../middleware/auth.js'
import { HttpError } from '../errors.js'

// metas de ahorro por moneda: el avance es el saldo actual de esa moneda
export const goalsRouter = Router()

// el monto objetivo se valida como texto y sin float, igual que en wallet.ts
function parseTarget(value: unknown) {
  const text = String(value ?? '').trim()
  if (!/^\d{1,12}(\.\d{1,8})?$/.test(text)) {
    throw new HttpError(400, 'Monto objetivo no válido')
  }
  if (Number(text) <= 0) {
    throw new HttpError(400, 'El monto objetivo debe ser mayor a 0')
  }
  return text
}

async function findCurrencyCode(value: unknown) {
  const code = String(value ?? '').toUpperCase()
  const { rows } = await pool.query(
    'SELECT code FROM currencies WHERE code = $1',
    [code],
  )
  if (!rows[0]) throw new HttpError(400, 'Moneda no válida')
  return code
}

// GET /api/goals: metas del usuario con lo ahorrado hasta ahora
goalsRouter.get('/goals', requireAuth, async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT g.id, g.name, g.currency_code AS currency,
            round(g.target_amount, c.decimals)::text AS "targetAmount",
            round(coalesce(b.amount, 0), c.decimals)::text AS saved,
            c.decimals, g.created_at
     FROM savings_goals g
     JOIN currencies c ON c.code = g.currency_code
     LEFT JOIN wallets w ON w.user_id = g.user_id
     LEFT JOIN balances b ON b.wallet_id = w.id AND b.currency_code = g.currency_code
     WHERE g.user_id = $1
     ORDER BY g.created_at DESC, g.id DESC`,
    [res.locals.userId],
  )
  res.json(rows)
})

// POST /api/goals  { name, currency, targetAmount }
goalsRouter.post('/goals', requireAuth, async (req, res) => {
  const name = String(req.body?.name ?? '').trim()
  if (!name) throw new HttpError(400, 'El nombre de la meta es obligatorio')
  if (name.length > 60) throw new HttpError(400, 'El nombre es demasiado largo')

  const currency = await findCurrencyCode(req.body?.currency)
  const targetAmount = parseTarget(req.body?.targetAmount)

  const { rows } = await pool.query(
    `INSERT INTO savings_goals (user_id, name, currency_code, target_amount)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [res.locals.userId, name, currency, targetAmount],
  )
  res.status(201).json({ id: rows[0].id })
})

// DELETE /api/goals/:id
goalsRouter.delete('/goals/:id', requireAuth, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    throw new HttpError(400, 'Meta no válida')
  }
  const { rowCount } = await pool.query(
    'DELETE FROM savings_goals WHERE id = $1 AND user_id = $2',
    [id, res.locals.userId],
  )
  if (!rowCount) throw new HttpError(404, 'Meta no encontrada')
  res.json({ ok: true })
})
