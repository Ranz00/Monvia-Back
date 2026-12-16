import { describe, it, expect, vi, beforeEach } from 'vitest'
import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createTestApp } from './helpers/app.js'
import { createToken } from '../src/middleware/auth.js'

const { queryMock, withTransactionMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
}))

vi.mock('../src/db/pool.js', () => ({
  pool: { query: queryMock },
  withTransaction: withTransactionMock,
}))

describe('Auth y middleware', () => {
  const app = createTestApp()

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret'
    vi.clearAllMocks()
  })

  it('1. rechaza el registro si el correo ya existe (409)', async () => {
    withTransactionMock.mockRejectedValueOnce({ code: '23505' })

    const res = await request(app).post('/api/auth/register').send({
      name: 'Ana',
      email: 'ana@example.com',
      password: 'password123',
    })

    expect(res.status).toBe(409)
    expect(res.body).toEqual({ error: 'Ya existe una cuenta con ese correo' })
  })

  it('2. rechaza el login con contraseña incorrecta (401)', async () => {
    const hash = await bcrypt.hash('correcta123', 4)
    queryMock.mockResolvedValueOnce({
      rows: [
        { id: 1, name: 'Ana', email: 'ana@example.com', password_hash: hash },
      ],
    })

    const res = await request(app).post('/api/auth/login').send({
      email: 'ana@example.com',
      password: 'otra-password',
    })

    expect(res.status).toBe(401)
    expect(res.body).toEqual({ error: 'Correo o contraseña incorrectos' })
  })

  it('3. bloquea /api/me sin token y permite el acceso con JWT válido', async () => {
    const sinToken = await request(app).get('/api/me')
    expect(sinToken.status).toBe(401)

    const token = createToken(7)
    queryMock
      .mockResolvedValueOnce({
        rows: [{ id: 7, name: 'Ana', email: 'ana@example.com' }],
      })
      .mockResolvedValueOnce({
        rows: [
          { currency: 'USD', name: 'US Dollar', decimals: 2, amount: '100.00' },
        ],
      })

    const conToken = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${token}`)

    expect(conToken.status).toBe(200)
    expect(conToken.body.user.id).toBe(7)
  })

  it('4. rechaza un nombre inválido (400)', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'A', email: 'a@b.com', password: 'password123' })
    expect(res.status).toBe(400)
  })

  it('5. rechaza un correo inválido (400)', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        name: 'Ana',
        email: 'jsjsjsjsja@jejsjsj',
        password: 'password123',
      })
    expect(res.status).toBe(400)
  })

  it('6. rechaza una contraseña corta (400)', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Ana', email: 'ana@example.com', password: '1234567' })
    expect(res.status).toBe(400)
  })

  it('7. rechaza un nombre de más de 40 letras (400)', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        name: 'a'.repeat(41),
        email: 'ana@example.com',
        password: 'password123',
      })
    expect(res.status).toBe(400)
    expect(res.body).toEqual({
      error: 'El nombre debe tener entre 2 y 40 letras y espacios',
    })
  })

  it('8. rechaza un correo de más de 120 caracteres (400)', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        name: 'Ana',
        email: `${'a'.repeat(110)}@example.com`,
        password: 'password123',
      })
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'El correo es demasiado largo' })
  })

  it('9. rechaza una contraseña de más de 72 caracteres (400)', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Ana', email: 'ana@example.com', password: 'a'.repeat(73) })
    expect(res.status).toBe(400)
    expect(res.body).toEqual({
      error: 'La contraseña no puede superar 72 caracteres',
    })
  })
})
