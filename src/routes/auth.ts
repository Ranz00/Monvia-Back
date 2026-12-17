import crypto from 'node:crypto'
import { Router } from 'express'
import bcrypt from 'bcryptjs'
import { pool, withTransaction } from '../db/pool.js'
import { createToken } from '../middleware/auth.js'
import { HttpError } from '../errors.js'
import { sendVerificationEmail } from '../services/email.js'

export const authRouter = Router()

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const NAME_REGEX = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ ]{2,40}$/
const MAX_EMAIL = 120
const MIN_PASSWORD = 8
const MAX_PASSWORD = 72 // bcrypt ignora lo que pasa de 72 bytes

function validateName(name: string) {
  if (!name) throw new HttpError(400, 'El nombre es obligatorio')
  if (!NAME_REGEX.test(name)) {
    throw new HttpError(400, 'El nombre debe tener entre 2 y 40 letras y espacios')
  }
}

function validateEmail(email: string) {
  if (email.length > MAX_EMAIL) throw new HttpError(400, 'El correo es demasiado largo')
  if (!EMAIL_REGEX.test(email)) throw new HttpError(400, 'El correo no es válido')
}

function validatePassword(password: string) {
  if (password.length < MIN_PASSWORD) {
    throw new HttpError(400, `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres`)
  }
  if (password.length > MAX_PASSWORD) {
    throw new HttpError(400, `La contraseña no puede superar ${MAX_PASSWORD} caracteres`)
  }
}

const VERIFICATION_TTL_MINUTES = 15

function generateVerificationCode(): string {
  return crypto.randomInt(100000, 1000000).toString()
}

function getExpirationDate(): Date {
  return new Date(Date.now() + VERIFICATION_TTL_MINUTES * 60 * 1000)
}

// POST /api/auth/register  { name, email, password }
// crea el usuario, su wallet, un saldo en 0 por cada moneda y envía el código por correo
authRouter.post('/register', async (req, res) => {
  const name = String(req.body?.name ?? '').trim()
  const email = String(req.body?.email ?? '').trim().toLowerCase()
  const password = String(req.body?.password ?? '')

  validateName(name)
  validateEmail(email)
  validatePassword(password)
  const passwordHash = await bcrypt.hash(password, 10)
  const verificationCode = generateVerificationCode()
  const verificationExpiresAt = getExpirationDate()

  try {
    const user = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO users (
           name,
           email,
           password_hash,
           email_verified,
           verification_code,
           verification_expires_at
         )
         VALUES ($1, $2, $3, false, $4, $5)
         RETURNING id, name, email, email_verified`,
        [name, email, passwordHash, verificationCode, verificationExpiresAt],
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

    let emailSent = true
    try {
      await sendVerificationEmail({
        to: user.email,
        name: user.name,
        code: verificationCode,
      })
    } catch (err) {
      emailSent = false
      console.error('[SES] Error al enviar correo de verificación:', err)
    }

    res.status(201).json({
      token: createToken(Number(user.id)),
      user,
      emailSent,
      message: emailSent
        ? 'Cuenta creada. Revisá tu correo para ingresar el código de verificación.'
        : 'Cuenta creada, pero no se pudo enviar el correo en este momento. Podés reintentar el envío.',
    })
  } catch (err) {
    // 23505 = valor repetido en una columna UNIQUE (el email)
    if ((err as { code?: string }).code === '23505') {
      throw new HttpError(409, 'Ya existe una cuenta con ese correo')
    }
    throw err
  }
})

// POST /api/auth/verify-email  { email, code }
authRouter.post('/verify-email', async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase()
  const code = String(req.body?.code ?? '').trim()

  if (!EMAIL_REGEX.test(email)) throw new HttpError(400, 'El correo no es válido')
  if (!code) throw new HttpError(400, 'El código de verificación es obligatorio')

  const { rows } = await pool.query(
    `SELECT id, name, email, email_verified, verification_code, verification_expires_at
     FROM users
     WHERE email = $1`,
    [email],
  )
  const user = rows[0]

  if (!user) {
    throw new HttpError(404, 'No existe una cuenta con ese correo')
  }

  if (user.email_verified) {
    res.json({
      token: createToken(Number(user.id)),
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        email_verified: true,
      },
      message: 'El correo ya estaba verificado',
    })
    return
  }

  if (!user.verification_code || user.verification_code !== code) {
    throw new HttpError(400, 'El código de verificación es incorrecto')
  }

  if (
    !user.verification_expires_at ||
    new Date(user.verification_expires_at).getTime() < Date.now()
  ) {
    throw new HttpError(400, 'El código de verificación expiró. Solicitá uno nuevo.')
  }

  const updated = await pool.query(
    `UPDATE users
     SET email_verified = true,
         verification_code = NULL,
         verification_expires_at = NULL
     WHERE id = $1
     RETURNING id, name, email, email_verified`,
    [user.id],
  )

  const verifiedUser = updated.rows[0]

  res.json({
    token: createToken(Number(verifiedUser.id)),
    user: verifiedUser,
    message: 'Correo verificado correctamente',
  })
})

// POST /api/auth/resend-verification  { email }
authRouter.post('/resend-verification', async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase()

  validateEmail(email)

  const { rows } = await pool.query(
    'SELECT id, name, email, email_verified FROM users WHERE email = $1',
    [email],
  )
  const user = rows[0]

  if (!user) {
    throw new HttpError(404, 'No existe una cuenta con ese correo')
  }

  if (user.email_verified) {
    res.json({ message: 'Ese correo ya está verificado' })
    return
  }

  const verificationCode = generateVerificationCode()
  const verificationExpiresAt = getExpirationDate()

  await pool.query(
    `UPDATE users
     SET verification_code = $1,
         verification_expires_at = $2
     WHERE id = $3`,
    [verificationCode, verificationExpiresAt, user.id],
  )

  try {
    await sendVerificationEmail({
      to: user.email,
      name: user.name,
      code: verificationCode,
    })
  } catch (err) {
    console.error('[SES] Error al reenviar correo de verificación:', err)
    throw new HttpError(502, 'No se pudo enviar el correo de verificación')
  }

  res.json({ message: 'Se envió un nuevo código de verificación a tu correo' })
})

// POST /api/auth/login  { email, password }
authRouter.post('/login', async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase()
  const password = String(req.body?.password ?? '')

  const { rows } = await pool.query(
    'SELECT id, name, email, email_verified, password_hash FROM users WHERE email = $1 AND NOT is_system',
    [email],
  )
  const user = rows[0]

  // mismo mensaje en los dos casos para no revelar qué correos existen
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw new HttpError(401, 'Correo o contraseña incorrectos')
  }

  res.json({
    token: createToken(Number(user.id)),
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      email_verified: Boolean(user.email_verified),
    },
  })
})
