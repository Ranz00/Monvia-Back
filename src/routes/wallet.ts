import { Router, type Request } from 'express'
import type { PoolClient } from 'pg'
import { pool, withTransaction } from '../db/pool.js'
import { requireAuth } from '../middleware/auth.js'
import { HttpError } from '../errors.js'
import { getRate } from '../services/rates.js'

export const walletRouter = Router()
// todas las rutas de este archivo piden estar logueado (requireAuth)

// ---------- helpers ----------

// busca la moneda o corta con 400
async function findCurrency(code: unknown) {
  const { rows } = await pool.query(
    'SELECT code, decimals FROM currencies WHERE code = $1',
    [String(code ?? '').toUpperCase()],
  )
  if (!rows[0]) throw new HttpError(400, 'Moneda no válida')
  return rows[0] as { code: string; decimals: number }
}

// el monto llega como texto ("150.50") y se valida sin pasarlo a float,
// así no se pierden decimales. La cuenta la hace PostgreSQL con NUMERIC.
function parseAmount(value: unknown, decimals: number) {
  const text = String(value ?? '').trim()
  const regex = new RegExp(`^\\d{1,12}(\\.\\d{1,${decimals}})?$`)

  if (!regex.test(text)) {
    throw new HttpError(400, `Monto no válido (máximo ${decimals} decimales)`)
  }
  if (Number(text) <= 0) throw new HttpError(400, 'El monto debe ser mayor a 0')
  return text
}

// devuelve el saldo del usuario en esa moneda y lo bloquea (FOR UPDATE)
// hasta que termine la operación, así dos requests no lo pisan
async function lockBalance(
  client: PoolClient,
  userId: number,
  currency: string,
) {
  // por si la moneda se agregó después de que el usuario se registró
  await client.query(
    `INSERT INTO balances (wallet_id, currency_code)
     SELECT id, $2 FROM wallets WHERE user_id = $1
     ON CONFLICT (wallet_id, currency_code) DO NOTHING`,
    [userId, currency],
  )
  const { rows } = await client.query(
    `SELECT b.id, b.amount
     FROM balances b JOIN wallets w ON w.id = b.wallet_id
     WHERE w.user_id = $1 AND b.currency_code = $2
     FOR UPDATE`,
    [userId, currency],
  )
  if (!rows[0]) throw new HttpError(404, 'Wallet no encontrada')
  return rows[0] as { id: string; amount: string }
}

// saldo de la cuenta de sistema (contraparte de los depósitos); su saldo puede ser negativo
async function lockSystemBalance(client: PoolClient, currency: string) {
  await client.query(
    `INSERT INTO balances (wallet_id, currency_code, allow_negative)
     SELECT w.id, $1, true FROM wallets w
     JOIN users u ON u.id = w.user_id
     WHERE u.is_system
     ON CONFLICT (wallet_id, currency_code) DO NOTHING`,
    [currency],
  )
  const { rows } = await client.query(
    `SELECT b.id, b.amount FROM balances b
     JOIN wallets w ON w.id = b.wallet_id
     JOIN users u ON u.id = w.user_id
     WHERE u.is_system AND b.currency_code = $1
     FOR UPDATE OF b`,
    [currency],
  )
  if (!rows[0]) throw new Error('Falta la cuenta de sistema (correr npm run db:init)')
  return rows[0] as { id: string; amount: string }
}

// el front puede mandar Idempotency-Key: si se repite, se devuelve la operación original
function idempotencyKey(req: Request) {
  const raw = req.get('Idempotency-Key')?.trim()
  if (!raw) return null
  if (raw.length > 200) throw new HttpError(400, 'Idempotency-Key no válida')
  return raw
}

// 23505 = valor repetido en una columna UNIQUE (acá, idempotency_key)
function esClaveRepetida(err: unknown) {
  return (err as { code?: string }).code === '23505'
}

// devuelve el depósito ya hecho con esa clave, o null si no existe
async function replayDeposit(userId: number, key: string) {
  const { rows } = await pool.query(
    `SELECT t.id AS "transactionId", le.currency_code AS currency,
            round(le.amount, c.decimals)::text AS amount
     FROM transactions t
     JOIN ledger_entries le ON le.transaction_id = t.id
     JOIN balances b ON b.id = le.balance_id
     JOIN wallets w ON w.id = b.wallet_id
     JOIN currencies c ON c.code = le.currency_code
     WHERE t.idempotency_key = $1 AND t.user_id = $2 AND t.type = 'deposit'
       AND w.user_id = $2
     LIMIT 1`,
    [key, userId],
  )
  return rows[0] ?? null
}

// devuelve la transferencia ya hecha con esa clave, o null si no existe
async function replayTransfer(userId: number, key: string) {
  const { rows } = await pool.query(
    `SELECT t.id AS "transactionId", c.code AS currency,
            round(abs(lo.amount), c.decimals)::text AS amount,
            u_dest.email AS "to"
     FROM transactions t
     JOIN ledger_entries lo ON lo.transaction_id = t.id AND lo.amount < 0
     JOIN balances bo ON bo.id = lo.balance_id
     JOIN wallets wo ON wo.id = bo.wallet_id
     JOIN currencies c ON c.code = lo.currency_code
     JOIN ledger_entries li ON li.transaction_id = t.id AND li.amount > 0
     JOIN balances bi ON bi.id = li.balance_id
     JOIN wallets wi ON wi.id = bi.wallet_id
     JOIN users u_dest ON u_dest.id = wi.user_id
     WHERE t.idempotency_key = $1 AND t.user_id = $2 AND t.type = 'transfer'
       AND wo.user_id = $2
     LIMIT 1`,
    [key, userId],
  )
  return rows[0] ?? null
}

// devuelve el swap ya hecho con esa clave, o null si no existe
async function replaySwap(userId: number, key: string) {
  const { rows } = await pool.query(
    `SELECT t.id AS "transactionId", cf.code AS "from", ct.code AS "to",
            round(abs(lo.amount), cf.decimals)::text AS amount,
            round(li.amount, ct.decimals)::text AS converted,
            lo.rate_applied AS rate
     FROM transactions t
     JOIN ledger_entries lo ON lo.transaction_id = t.id AND lo.amount < 0
     JOIN ledger_entries li ON li.transaction_id = t.id AND li.amount > 0
     JOIN balances bo ON bo.id = lo.balance_id
     JOIN wallets wo ON wo.id = bo.wallet_id
     JOIN balances bi ON bi.id = li.balance_id
     JOIN currencies cf ON cf.code = lo.currency_code
     JOIN currencies ct ON ct.code = li.currency_code
     WHERE t.idempotency_key = $1 AND t.user_id = $2 AND t.type = 'swap'
       AND wo.user_id = $2
     LIMIT 1`,
    [key, userId],
  )
  if (!rows[0]) return null
  return { ...rows[0], rate: Number(rows[0].rate) }
}

// ---------- rutas ----------

// GET /api/me: datos del usuario y sus saldos (uno por moneda)
walletRouter.get('/me', requireAuth, async (_req, res) => {
  const userId = res.locals.userId

  const user = await pool.query(
    'SELECT id, name, email FROM users WHERE id = $1',
    [userId],
  )
  if (!user.rows[0]) throw new HttpError(404, 'Usuario no encontrado')

  // LEFT JOIN: si falta el saldo de alguna moneda, aparece en 0
  const balances = await pool.query(
    `SELECT c.code AS currency, c.name, c.decimals,
            round(coalesce(b.amount, 0), c.decimals)::text AS amount
     FROM currencies c
     LEFT JOIN wallets w ON w.user_id = $1
     LEFT JOIN balances b ON b.wallet_id = w.id AND b.currency_code = c.code
     ORDER BY c.type DESC, c.code = 'USD' DESC, c.code`,
    [userId],
  )

  res.json({ user: user.rows[0], balances: balances.rows })
})

// GET /api/transactions: últimos 20 movimientos con sus asientos
walletRouter.get('/transactions', requireAuth, async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT t.id, t.type, t.status, t.created_at,
            json_agg(json_build_object(
              'currency', le.currency_code,
              'amount', round(le.amount, c.decimals)::text,
              'rate', le.rate_applied::text
            ) ORDER BY le.amount) AS entries
     FROM transactions t
     JOIN ledger_entries le ON le.transaction_id = t.id
     JOIN balances b ON b.id = le.balance_id
     JOIN wallets w ON w.id = b.wallet_id
     JOIN users u ON u.id = w.user_id
     JOIN currencies c ON c.code = le.currency_code
        WHERE NOT u.is_system
          AND (t.user_id = $1
               OR EXISTS (
                 SELECT 1
                 FROM ledger_entries le2
                 JOIN balances b2 ON b2.id = le2.balance_id
                 JOIN wallets w2 ON w2.id = b2.wallet_id
                 WHERE le2.transaction_id = t.id AND w2.user_id = $1
               ))
     GROUP BY t.id
     ORDER BY t.created_at DESC, t.id DESC
     LIMIT 20`,
    [res.locals.userId],
  )
  res.json(rows)
})

// POST /api/deposit  { currency, amount }: depósito simulado, sin pasarela
walletRouter.post('/deposit', requireAuth, async (req, res) => {
  const userId = res.locals.userId
  const key = idempotencyKey(req)
  if (key) {
    const previo = await replayDeposit(userId, key)
    if (previo) return res.status(200).json(previo)
  }

  const currency = await findCurrency(req.body?.currency)
  const amount = parseAmount(req.body?.amount, currency.decimals)

  try {
    const transactionId = await withTransaction(async (client) => {
      const balance = await lockBalance(client, userId, currency.code)
      const sistema = await lockSystemBalance(client, currency.code)

      await client.query(
        'UPDATE balances SET amount = amount + $1 WHERE id = $2',
        [amount, balance.id],
      )
      // la contraparte del depósito queda en la cuenta de sistema (negativa)
      await client.query(
        'UPDATE balances SET amount = amount - $1 WHERE id = $2',
        [amount, sistema.id],
      )
      const tx = await client.query(
        `INSERT INTO transactions (user_id, type, idempotency_key)
         VALUES ($1, 'deposit', $2) RETURNING id`,
        [userId, key],
      )
      // dos asientos que suman cero: +monto al usuario y -monto al sistema
      await client.query(
        `INSERT INTO ledger_entries (transaction_id, balance_id, currency_code, amount)
         VALUES ($1, $2, $3, $4), ($1, $5, $3, -$4::numeric)`,
        [tx.rows[0].id, balance.id, currency.code, amount, sistema.id],
      )
      return tx.rows[0].id
    })

    res.status(201).json({ transactionId, currency: currency.code, amount })
  } catch (err) {
    // dos pedidos con la misma clave a la vez: el segundo devuelve el resultado del primero
    if (key && esClaveRepetida(err)) {
      const previo = await replayDeposit(userId, key)
      if (previo) return res.status(200).json(previo)
    }
    throw err
  }
})

// POST /api/transfers  { email, currency, amount }: envía saldo a otro usuario
walletRouter.post('/transfers', requireAuth, async (req, res) => {
  const userId = res.locals.userId
  const key = idempotencyKey(req)
  if (key) {
    const previo = await replayTransfer(userId, key)
    if (previo) return res.status(200).json(previo)
  }

  const currency = await findCurrency(req.body?.currency)
  const amount = parseAmount(req.body?.amount, currency.decimals)
  const email = String(req.body?.email ?? '')
    .trim()
    .toLowerCase()

  if (!email)
    throw new HttpError(400, 'El correo del destinatario es obligatorio')

  const dest = await pool.query(
    'SELECT id FROM users WHERE email = $1 AND NOT is_system',
    [email],
  )
  if (!dest.rows[0])
    throw new HttpError(404, 'No existe una cuenta con ese correo')

  const destId = Number(dest.rows[0].id)
  if (destId === Number(userId))
    throw new HttpError(400, 'No puedes transferirte a ti mismo')

  try {
    const transactionId = await withTransaction(async (client) => {
    // bloquea las dos cuentas en orden de id para evitar deadlocks
    const [firstId, secondId] = [Number(userId), destId].sort((a, b) => a - b)
    const first = await lockBalance(client, firstId, currency.code)
    const second = await lockBalance(client, secondId, currency.code)
    const from = Number(userId) === firstId ? first : second
    const to = Number(userId) === firstId ? second : first

    const enough = await client.query(
      'SELECT $1::numeric >= $2::numeric AS ok',
      [from.amount, amount],
    )
    if (!enough.rows[0].ok) throw new HttpError(400, 'Saldo insuficiente')

    await client.query(
      'UPDATE balances SET amount = amount - $1 WHERE id = $2',
      [amount, from.id],
    )
    await client.query(
      'UPDATE balances SET amount = amount + $1 WHERE id = $2',
      [amount, to.id],
    )

    const tx = await client.query(
      `INSERT INTO transactions (user_id, type, idempotency_key)
       VALUES ($1, 'transfer', $2) RETURNING id`,
      [userId, key],
    )
    // dos asientos: sale del que envía (negativo), entra al que recibe (positivo)
    await client.query(
      `INSERT INTO ledger_entries (transaction_id, balance_id, currency_code, amount)
       VALUES ($1, $2, $3, -$4::numeric), ($1, $5, $6, $4)`,
      [tx.rows[0].id, from.id, currency.code, amount, to.id, currency.code],
    )
    return tx.rows[0].id
    })

    res
      .status(201)
      .json({ transactionId, currency: currency.code, amount, to: email })
  } catch (err) {
    if (key && esClaveRepetida(err)) {
      const previo = await replayTransfer(userId, key)
      if (previo) return res.status(200).json(previo)
    }
    throw err
  }
})

// POST /api/swap  { from, to, amount }: intercambio entre monedas propias
// ej: 500 USD -> EUR. Resta en "from" y suma el equivalente en "to".
walletRouter.post('/swap', requireAuth, async (req, res) => {
  const userId = res.locals.userId
  const key = idempotencyKey(req)
  if (key) {
    const previo = await replaySwap(userId, key)
    if (previo) return res.status(200).json(previo)
  }

  const from = await findCurrency(req.body?.from)
  const to = await findCurrency(req.body?.to)
  if (from.code === to.code)
    throw new HttpError(400, 'Elige dos monedas distintas')

  const amount = parseAmount(req.body?.amount, from.decimals)

  // la tasa se pide antes de abrir la transacción: no tenemos la BD
  // bloqueada mientras esperamos a una API externa
  let rate: number
  let rateSource: string
  try {
    const cotizacion = await getRate(from.code, to.code)
    rate = cotizacion.rate
    rateSource = cotizacion.source
  } catch {
    throw new HttpError(
      503,
      'No se pudo obtener la cotización, intenta de nuevo',
    )
  }

  let result: { transactionId: string; converted: string }
  try {
    result = await withTransaction(async (client) => {
      // se bloquean en orden alfabético para que dos swaps cruzados no se traben
      const [first, second] = [from.code, to.code].sort()
      const locked = {
        [first]: await lockBalance(client, userId, first),
        [second]: await lockBalance(client, userId, second),
      }
      const fromBalance = locked[from.code]
      const toBalance = locked[to.code]

      // comparación y cálculo en NUMERIC, redondeado a los decimales de la moneda destino
      const calc = await client.query(
        `SELECT $1::numeric >= $2::numeric AS enough,
                round($2::numeric * $3::numeric, $4) AS converted`,
        [fromBalance.amount, amount, rate, to.decimals],
      )
      const { enough, converted } = calc.rows[0]
      if (!enough) throw new HttpError(400, 'Saldo insuficiente')
      if (Number(converted) <= 0) {
        throw new HttpError(400, 'El monto es muy chico para convertirlo')
      }

      await client.query(
        'UPDATE balances SET amount = amount - $1 WHERE id = $2',
        [amount, fromBalance.id],
      )
      await client.query(
        'UPDATE balances SET amount = amount + $1 WHERE id = $2',
        [converted, toBalance.id],
      )

      const tx = await client.query(
        `INSERT INTO transactions (user_id, type, rate_source, idempotency_key)
         VALUES ($1, 'swap', $2, $3) RETURNING id`,
        [userId, rateSource, key],
      )
      // dos asientos: lo que sale (negativo) y lo que entra (positivo)
      await client.query(
        `INSERT INTO ledger_entries (transaction_id, balance_id, currency_code, amount, rate_applied)
         VALUES ($1, $2, $3, -$4::numeric, $6), ($1, $5, $7, $8, $6)`,
        [
          tx.rows[0].id,
          fromBalance.id,
          from.code,
          amount,
          toBalance.id,
          rate,
          to.code,
          converted,
        ],
      )
      return { transactionId: tx.rows[0].id, converted: String(converted) }
    })
  } catch (err) {
    if (key && esClaveRepetida(err)) {
      const previo = await replaySwap(userId, key)
      if (previo) return res.status(200).json(previo)
    }
    throw err
  }

  res.status(201).json({
    transactionId: result.transactionId,
    from: from.code,
    to: to.code,
    amount,
    converted: result.converted,
    rate,
  })
})
