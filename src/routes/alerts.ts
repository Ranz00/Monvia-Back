import { Router } from 'express'
import { pool } from '../db/pool.js'
import { requireAuth } from '../middleware/auth.js'
import { HttpError } from '../errors.js'
import { getRate } from '../services/rates.js'

// alertas de tasa: se revisan cuando el usuario pide sus alertas (no hay scheduler)
export const alertsRouter = Router()

// POST /api/alerts  { base, quote, direction: 'above' | 'below', targetRate }
alertsRouter.post('/alerts', requireAuth, async (req, res) => {
  const base = String(req.body?.base ?? '').toUpperCase()
  const quote = String(req.body?.quote ?? '').toUpperCase()
  const direction = String(req.body?.direction ?? '')
  const targetRate = String(req.body?.targetRate ?? '').trim()

  if (base === quote) throw new HttpError(400, 'Elige dos monedas distintas')
  if (direction !== 'above' && direction !== 'below') {
    throw new HttpError(400, 'La condición debe ser "above" o "below"')
  }
  if (!/^\d{1,12}(\.\d{1,8})?$/.test(targetRate) || Number(targetRate) <= 0) {
    throw new HttpError(400, 'Tasa objetivo no válida')
  }

  const monedas = await pool.query(
    'SELECT code FROM currencies WHERE code IN ($1, $2)',
    [base, quote],
  )
  if (monedas.rows.length !== 2) throw new HttpError(400, 'Moneda no válida')

  const { rows } = await pool.query(
    `INSERT INTO rate_alerts (user_id, base, quote, direction, target_rate)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [res.locals.userId, base, quote, direction, targetRate],
  )
  res.status(201).json({ id: rows[0].id })
})

// GET /api/alerts: devuelve las alertas y evalúa las pendientes con la tasa actual
alertsRouter.get('/alerts', requireAuth, async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id, base, quote, direction, target_rate::text AS "targetRate",
            triggered_at AS "triggeredAt", triggered_rate::text AS "triggeredRate",
            created_at
     FROM rate_alerts WHERE user_id = $1
     ORDER BY created_at DESC, id DESC`,
    [res.locals.userId],
  )

  const alerts = []
  for (const alert of rows) {
    let rate: number | null = null
    try {
      rate = (await getRate(alert.base, alert.quote)).rate
    } catch {
      // sin cotización disponible: la alerta sigue pendiente
    }

    if (!alert.triggeredAt && rate !== null) {
      const target = Number(alert.targetRate)
      const cumple = alert.direction === 'above' ? rate >= target : rate <= target
      if (cumple) {
        const upd = await pool.query(
          `UPDATE rate_alerts SET triggered_at = now(), triggered_rate = $1
           WHERE id = $2 AND triggered_at IS NULL RETURNING triggered_at`,
          [rate, alert.id],
        )
        if (upd.rows[0]) {
          alert.triggeredAt = upd.rows[0].triggered_at
          alert.triggeredRate = String(rate)
        }
      }
    }

    // rate actual sirve para mostrar en pantalla sin otra llamada
    alerts.push({ ...alert, rate })
  }

  res.json(alerts)
})

// DELETE /api/alerts/:id
alertsRouter.delete('/alerts/:id', requireAuth, async (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isInteger(id) || id <= 0) {
    throw new HttpError(400, 'Alerta no válida')
  }
  const { rowCount } = await pool.query(
    'DELETE FROM rate_alerts WHERE id = $1 AND user_id = $2',
    [id, res.locals.userId],
  )
  if (!rowCount) throw new HttpError(404, 'Alerta no encontrada')
  res.json({ ok: true })
})
