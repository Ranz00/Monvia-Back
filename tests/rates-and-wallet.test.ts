import { describe, it, expect, vi, beforeEach } from 'vitest'
import request from 'supertest'
import { createTestApp } from './helpers/app.js'
import { createToken } from '../src/middleware/auth.js'
import { getRate } from '../src/services/rates.js'

const { queryMock, withTransactionMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  withTransactionMock: vi.fn(),
}))

vi.mock('../src/db/pool.js', () => ({
  pool: { query: queryMock },
  withTransaction: withTransactionMock,
}))

describe('Rates y Wallet', () => {
  const app = createTestApp()

  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret'
    vi.clearAllMocks()
  })

  it('4. reutiliza la caché de Frankfurter en getRate sin repetir fetch', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        { date: '2026-12-13', base: 'USD', quote: 'EUR', rate: 0.92 },
      ],
    })
    vi.stubGlobal('fetch', fetchMock)

    const first = await getRate('USD', 'EUR')
    const second = await getRate('USD', 'EUR')

    expect(first.rate).toBe(0.92)
    expect(second.rate).toBe(0.92)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('5. registra un depósito válido en POST /api/deposit (201)', async () => {
    const token = createToken(1)
    queryMock.mockResolvedValueOnce({
      rows: [{ code: 'USD', decimals: 2 }],
    })

    const clientQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] }) // INSERT balances ON CONFLICT DO NOTHING
      .mockResolvedValueOnce({ rows: [{ id: '10', amount: '50.00' }] }) // FOR UPDATE
      .mockResolvedValueOnce({ rows: [] }) // UPDATE balances
      .mockResolvedValueOnce({ rows: [{ id: 99 }] }) // INSERT transactions
      .mockResolvedValueOnce({ rows: [] }) // INSERT ledger_entries

    withTransactionMock.mockImplementationOnce(async (cb) => cb({ query: clientQuery }))

    const res = await request(app)
      .post('/api/deposit')
      .set('Authorization', `Bearer ${token}`)
      .send({ currency: 'USD', amount: '150.50' })

    expect(res.status).toBe(201)
    expect(res.body).toEqual({
      transactionId: 99,
      currency: 'USD',
      amount: '150.50',
    })
  })

  it('6. rechaza un swap cuando el saldo es insuficiente (400)', async () => {
    const token = createToken(1)
    queryMock
      .mockResolvedValueOnce({ rows: [{ code: 'USD', decimals: 2 }] })
      .mockResolvedValueOnce({ rows: [{ code: 'EUR', decimals: 2 }] })

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [{ date: '2026-12-13', base: 'USD', quote: 'EUR', rate: 0.92 }],
      }),
    )

    const clientQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: '2', amount: '10.00' }] }) // EUR balance
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: '1', amount: '20.00' }] }) // USD balance
      .mockResolvedValueOnce({ rows: [{ enough: false, converted: '46.00' }] })

    withTransactionMock.mockImplementationOnce(async (cb) => cb({ query: clientQuery }))

    const res = await request(app)
      .post('/api/swap')
      .set('Authorization', `Bearer ${token}`)
      .send({ from: 'USD', to: 'EUR', amount: '50.00' })

    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'Saldo insuficiente' })
  })
})