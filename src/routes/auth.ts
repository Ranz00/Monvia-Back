import { Router } from 'express'
import bcrypt from 'bcryptjs'
import { pool, withTransaction } from '../db/pool.js'
import { createToken } from '../middleware/auth.js'
import { HttpError } from '../errors.js'

export const authRouter = Router()

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// POST /api/auth/register  { name, email, password }
// crea el usuario, su wallet y un saldo en 0 por cada moneda
authRouter.post('/register', async (req, res) => {
  const name = String(req.body?.name ?? '').trim()
  const email = String(req.body?.email ?? '').trim().toLowerCase()
  const password = String(req.body?.password ?? '')

  if (!name) throw new HttpError(400, 'El nombre es obligatorio')
  if (!EMAIL_REGEX.test(email)) throw new HttpError(400, 'El correo no es válido')
  if (password.length < 6) {
    throw new HttpError(400, 'La contraseña debe tener al menos 6 caracteres')
  }

  const passwordHash = await bcrypt.hash(password, 10)

  try {
    const user = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO users (name, email, password_hash)
         VALUES ($1, $2, $3)
         RETURNING id, name, email`,
        [name, email, passwordHash],
      )
      const newUser = rows[0]

      const wallet = await client.query(
        'INSERT INTO wallets (user_id) VALUES ($1) RETURNING id',
        [newUser.id],
      )
      await client.query(
        `INSERT INTO balances (wallet_id, currency_code)
         SELECT $1, code FROM currencies`,
        [wallet.rows[0].id],
      )
      return newUser
    })

    res.status(201).json({ token: createToken(Number(user.id)), user })
  } catch (err) {
    // 23505 = valor repetido en una columna UNIQUE (el email)
    if ((err as { code?: string }).code === '23505') {
      throw new HttpError(409, 'Ya existe una cuenta con ese correo')
    }
    throw err
  }
})

// POST /api/auth/login  { email, password }
authRouter.post('/login', async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase()
  const password = String(req.body?.password ?? '')

  const { rows } = await pool.query(
    'SELECT id, name, email, password_hash FROM users WHERE email = $1',
    [email],
  )
  const user = rows[0]

  // mismo mensaje en los dos casos para no revelar qué correos existen
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw new HttpError(401, 'Correo o contraseña incorrectos')
  }

  res.json({
    token: createToken(Number(user.id)),
    user: { id: user.id, name: user.name, email: user.email },
  })
})
