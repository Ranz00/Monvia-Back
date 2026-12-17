import { Router } from 'express'
import { pool } from '../db/pool.js'
import { requireAuth } from '../middleware/auth.js'
import { HttpError } from '../errors.js'

// exportación de movimientos a CSV con filtros opcionales
export const exportRouter = Router()

const TIPOS = ['deposit', 'buy', 'sell', 'swap', 'transfer']

// comillas dobles solo si el texto puede romper las columnas del CSV
function csvField(value: unknown) {
  const text = String(value ?? '')
  return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

// GET /api/transactions.csv?currency=&type=&from=&to=  (fechas aaaa-mm-dd)
exportRouter.get('/transactions.csv', requireAuth, async (req, res) => {
  const currency = String(req.query.currency ?? '').toUpperCase() || null
  const type = String(req.query.type ?? '') || null
  const from = String(req.query.from ?? '') || null
  const to = String(req.query.to ?? '') || null
  const fecha = /^\d{4}-\d{2}-\d{2}$/

  if ((from && !fecha.test(from)) || (to && !fecha.test(to))) {
    throw new HttpError(400, 'Fecha no válida (usar aaaa-mm-dd)')
  }
  if (type && !TIPOS.includes(type)) {
    throw new HttpError(400, 'Tipo de movimiento no válido')
  }

  const userId = res.locals.userId
  const { rows } = await pool.query(
    `SELECT to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS fecha,
            t.type, t.status, t.rate_source,
            le.currency_code AS moneda,
            round(le.amount, c.decimals)::text AS monto,
            round(le.rate_applied, 8)::text AS tasa
     FROM transactions t
     JOIN ledger_entries le ON le.transaction_id = t.id
     JOIN balances b ON b.id = le.balance_id
     JOIN wallets w ON w.id = b.wallet_id
     JOIN users u ON u.id = w.user_id
     JOIN currencies c ON c.code = le.currency_code
     WHERE NOT u.is_system
       AND (t.user_id = $1
            OR EXISTS (
              SELECT 1 FROM ledger_entries le2
              JOIN balances b2 ON b2.id = le2.balance_id
              JOIN wallets w2 ON w2.id = b2.wallet_id
              WHERE le2.transaction_id = t.id AND w2.user_id = $1
            ))
       AND ($2::text IS NULL OR le.currency_code = $2)
       AND ($3::text IS NULL OR t.type = $3)
       AND ($4::date IS NULL OR t.created_at >= $4::date)
       AND ($5::date IS NULL OR t.created_at < $5::date + 1)
     ORDER BY t.created_at DESC, t.id DESC, le.id`,
    [userId, currency, type, from, to],
  )

  const lineas = ['fecha,tipo,estado,moneda,monto,tasa,fuente']
  for (const r of rows) {
    lineas.push(
      [r.fecha, r.type, r.status, r.moneda, r.monto, r.tasa, r.rate_source]
        .map(csvField)
        .join(','),
    )
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader(
    'Content-Disposition',
    'attachment; filename="monvia-movimientos.csv"',
  )
  // BOM al inicio para que Excel respete los acentos
  res.send('\uFEFF' + lineas.join('\r\n') + '\r\n')
})
