import { describe, it, expect, vi, beforeEach } from 'vitest'
import request from 'supertest'
import { createTestApp } from './helpers/app.js'
import { createToken } from '../src/middleware/auth.js'
import { getRate, getRates } from '../src/services/rates.js'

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

  it('4. reutiliza la caché de CurrencyFreaks en getRate sin repetir fetch', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ date: '2026-12-13', base: 'USD', rates: { EUR: 0.92 } }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const first = await getRate('USD', 'EUR')
    const second = await getRate('USD', 'EUR')

    expect(first.rate).toBe(0.92)
    expect(first.source).toBe('CurrencyFreaks')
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
      .mockResolvedValueOnce({ rows: [] }) // INSERT balances usuario ON CONFLICT DO NOTHING
      .mockResolvedValueOnce({ rows: [{ id: '10', amount: '50.00' }] }) // FOR UPDATE usuario
      .mockResolvedValueOnce({ rows: [] }) // INSERT balances sistema ON CONFLICT DO NOTHING
      .mockResolvedValueOnce({ rows: [{ id: '20', amount: '0.00' }] }) // FOR UPDATE sistema
      .mockResolvedValueOnce({ rows: [] }) // UPDATE balance usuario
      .mockResolvedValueOnce({ rows: [] }) // UPDATE balance sistema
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

  it('7. usa Frankfurter como respaldo si CurrencyFreaks falla', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('currencyfreaks')) return { ok: false, status: 503 }
      return {
        ok: true,
        json: async () => [
          { date: '2026-12-13', base: 'GBP', quote: 'USD', rate: 1.3 },
        ],
      }
    })
    vi.stubGlobal('fetch', fetchMock)

    const rate = await getRate('GBP', 'USD')

    expect(rate.rate).toBe(1.3)
    expect(rate.source).toBe('Frankfurter')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('8. si las dos fuentes fallan usa la última tasa guardada', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('sin red')))
    queryMock.mockResolvedValueOnce({
      rows: [{ rate: '0.00002', fetched_at: new Date().toISOString() }],
    })

    const rate = await getRate('USD', 'BTC')

    expect(rate.rate).toBe(0.00002)
    expect(rate.source).toBe('última guardada')
  })

  it('9. sin tasa disponible getRate falla', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('sin red')))
    queryMock.mockResolvedValueOnce({ rows: [] })

    await expect(getRate('EUR', 'GBP')).rejects.toThrow('No hay tasa')
  })

  it('9b. getRates devuelve también la tasa de la segunda fuente para comparar', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('currencyfreaks')) {
        return {
          ok: true,
          json: async () => ({
            date: '2026-12-16',
            base: 'USD',
            rates: { EUR: 0.92, GBP: 0.77 },
          }),
        }
      }
      return {
        ok: true,
        json: async () => [
          { date: '2026-12-16', base: 'USD', quote: 'EUR', rate: 0.93 },
          { date: '2026-12-16', base: 'USD', quote: 'GBP', rate: 0.78 },
        ],
      }
    })
    vi.stubGlobal('fetch', fetchMock)

    const res = await getRates('USD', ['EUR', 'GBP'])

    expect(res.source).toBe('CurrencyFreaks')
    expect(res.rates).toEqual({ EUR: 0.92, GBP: 0.77 })
    expect(res.alternativas).toEqual({
      EUR: { rate: 0.93, source: 'Frankfurter' },
      GBP: { rate: 0.78, source: 'Frankfurter' },
    })
  })

  it('10. el depósito registra dos asientos (usuario y sistema) que suman cero', async () => {
    const token = createToken(1)
    queryMock.mockResolvedValueOnce({
      rows: [{ code: 'USD', decimals: 2 }],
    })

    const clientQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] }) // INSERT balances usuario
      .mockResolvedValueOnce({ rows: [{ id: '10', amount: '0.00' }] }) // FOR UPDATE usuario
      .mockResolvedValueOnce({ rows: [] }) // INSERT balances sistema
      .mockResolvedValueOnce({ rows: [{ id: '20', amount: '0.00' }] }) // FOR UPDATE sistema
      .mockResolvedValueOnce({ rows: [] }) // UPDATE usuario
      .mockResolvedValueOnce({ rows: [] }) // UPDATE sistema
      .mockResolvedValueOnce({ rows: [{ id: 99 }] }) // INSERT transactions
      .mockResolvedValueOnce({ rows: [] }) // INSERT ledger_entries

    withTransactionMock.mockImplementationOnce(async (cb) => cb({ query: clientQuery }))

    const res = await request(app)
      .post('/api/deposit')
      .set('Authorization', `Bearer ${token}`)
      .send({ currency: 'USD', amount: '150.50' })

    expect(res.status).toBe(201)
    const insert = clientQuery.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO ledger_entries'),
    )
    // el usuario recibe +150.50 y el sistema -150.50 (misma moneda y monto)
    expect(insert?.[1]).toEqual([99, '10', 'USD', '150.50', '20'])
    expect(String(insert?.[0])).toContain('-$4::numeric')
  })

  it('11. con Idempotency-Key repetida devuelve el depósito anterior sin duplicar', async () => {
    const token = createToken(1)
    queryMock.mockResolvedValueOnce({
      rows: [{ transactionId: '99', currency: 'USD', amount: '150.50' }],
    })

    const res = await request(app)
      .post('/api/deposit')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'dep-1')
      .send({ currency: 'USD', amount: '150.50' })

    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      transactionId: '99',
      currency: 'USD',
      amount: '150.50',
    })
    expect(withTransactionMock).not.toHaveBeenCalled()
  })

  it('12. con Idempotency-Key repetida devuelve el swap anterior sin pedir tasa', async () => {
    const token = createToken(1)
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          transactionId: '77',
          from: 'USD',
          to: 'EUR',
          amount: '10.00',
          converted: '9.30',
          rate: '0.93',
        },
      ],
    })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const res = await request(app)
      .post('/api/swap')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'swap-1')
      .send({ from: 'USD', to: 'EUR', amount: '10.00' })

    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      transactionId: '77',
      from: 'USD',
      to: 'EUR',
      amount: '10.00',
      converted: '9.30',
      rate: 0.93,
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(withTransactionMock).not.toHaveBeenCalled()
  })
})