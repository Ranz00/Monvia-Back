import { describe, it, expect, vi, beforeEach } from 'vitest'
import request from 'supertest'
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

describe('Transferencias', () => {
  const app = createTestApp()
  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret'
    vi.clearAllMocks()
  })

  it('rechaza transferirse a uno mismo (400)', async () => {
    const token = createToken(1)
    queryMock
      .mockResolvedValueOnce({ rows: [{ code: 'USD', decimals: 2 }] })
      .mockResolvedValueOnce({ rows: [{ id: 1 }] })

    const res = await request(app)
      .post('/api/transfers')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'yo@example.com', currency: 'USD', amount: '10.00' })

    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'No puedes transferirte a ti mismo' })
  })

  it('rechaza saldo insuficiente (400)', async () => {
    const token = createToken(1)
    queryMock
      .mockResolvedValueOnce({ rows: [{ code: 'USD', decimals: 2 }] })
      .mockResolvedValueOnce({ rows: [{ id: 2 }] })

    const clientQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: '10', amount: '5.00' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: '20', amount: '0.00' }] })
      .mockResolvedValueOnce({ rows: [{ ok: false }] })

    withTransactionMock.mockImplementationOnce(async (cb) =>
      cb({ query: clientQuery }),
    )

    const res = await request(app)
      .post('/api/transfers')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'otro@example.com', currency: 'USD', amount: '50.00' })

    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'Saldo insuficiente' })
  })

  it('registra una transferencia válida (201)', async () => {
    const token = createToken(1)
    queryMock
      .mockResolvedValueOnce({ rows: [{ code: 'USD', decimals: 2 }] })
      .mockResolvedValueOnce({ rows: [{ id: 2 }] })

    const clientQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: '10', amount: '100.00' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: '20', amount: '0.00' }] })
      .mockResolvedValueOnce({ rows: [{ ok: true }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 99 }] })
      .mockResolvedValueOnce({ rows: [] })

    withTransactionMock.mockImplementationOnce(async (cb) =>
      cb({ query: clientQuery }),
    )

    const res = await request(app)
      .post('/api/transfers')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'otro@example.com', currency: 'USD', amount: '25.00' })

    expect(res.status).toBe(201)
    expect(res.body).toEqual({
      transactionId: 99,
      currency: 'USD',
      amount: '25.00',
      to: 'otro@example.com',
    })
  })
})
