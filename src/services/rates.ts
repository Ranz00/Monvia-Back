// tasas de cambio: CurrencyFreaks como fuente principal y Frankfurter de respaldo.
// CurrencyFreaks Open Rates es gratis y no pide API key.
// Docs: https://currencyfreaks.com/open-rates-api y https://frankfurter.dev
import { pool } from '../db/pool.js'

const CURRENCYFREAKS = 'https://open-rates.currencyfreaks.com/rates'
const FRANKFURTER = 'https://api.frankfurter.dev/v2'

// la tasa guardada se reutiliza una hora antes de volver a consultar
const CACHE_MS = 60 * 60 * 1000
// si las dos fuentes fallan, se acepta la última guardada con estos límites
const STALE_FIAT_MS = 24 * 60 * 60 * 1000
const STALE_CRYPTO_MS = 2 * 60 * 60 * 1000

export type RateSource = 'CurrencyFreaks' | 'Frankfurter' | 'última guardada'

export type Rate = {
  date: string
  base: string
  quote: string
  rate: number
  source: RateSource
}

const cache = new Map<string, { at: number; data: Rate[] }>()

async function fetchCurrencyFreaks(base: string, quotes: string[]) {
  const res = await fetch(`${CURRENCYFREAKS}?base=${base}`)
  if (!res.ok) throw new Error(`CurrencyFreaks respondió ${res.status}`)

  const data = (await res.json()) as {
    date?: string
    rates?: Record<string, number>
  }
  const rates = data.rates ?? {}

  const list = quotes
    .filter((quote) => typeof rates[quote] === 'number')
    .map((quote) => ({
      date: data.date ?? '',
      base,
      quote,
      rate: rates[quote],
      source: 'CurrencyFreaks' as const,
    }))

  if (!list.length) throw new Error('CurrencyFreaks no devolvió las monedas pedidas')
  return list
}

async function fetchFrankfurter(base: string, quotes: string[]) {
  const res = await fetch(
    `${FRANKFURTER}/rates?base=${base}&quotes=${quotes.join(',')}`,
  )
  if (!res.ok) throw new Error(`Frankfurter respondió ${res.status}`)

  const data = (await res.json()) as {
    date: string
    base: string
    quote: string
    rate: number
  }[]

  return data.map((r) => ({
    date: r.date,
    base,
    quote: r.quote,
    rate: r.rate,
    source: 'Frankfurter' as const,
  }))
}

// guarda la última tasa de cada par para poder usarla si las fuentes fallan
async function saveRates(base: string, list: Rate[]) {
  try {
    for (const r of list) {
      await pool.query(
        `INSERT INTO exchange_rates (base, quote, rate, source)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (base, quote)
         DO UPDATE SET rate = EXCLUDED.rate, source = EXCLUDED.source,
                       fetched_at = now()`,
        [base, r.quote, r.rate, r.source],
      )
    }
  } catch {
    // si la tabla no está o la base falla, la tasa se devuelve igual
  }
}

async function staleRate(base: string, quote: string) {
  const maxAge = quote === 'BTC' ? STALE_CRYPTO_MS : STALE_FIAT_MS
  const { rows } = await pool.query(
    `SELECT rate, fetched_at FROM exchange_rates
     WHERE base = $1 AND quote = $2 AND fetched_at > $3`,
    [base, quote, new Date(Date.now() - maxAge)],
  )
  if (!rows[0]) return null

  return {
    date: new Date(rows[0].fetched_at).toISOString().slice(0, 10),
    base,
    quote,
    rate: Number(rows[0].rate),
    source: 'última guardada' as const,
  }
}

async function fetchRates(base: string, quotes: string[]): Promise<Rate[]> {
  const key = `${base}:${quotes.join(',')}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data

  try {
    const data = await fetchCurrencyFreaks(base, quotes)
    cache.set(key, { at: Date.now(), data })
    await saveRates(base, data)
    return data
  } catch {
    // sigue con Frankfurter
  }

  try {
    const data = await fetchFrankfurter(base, quotes)
    cache.set(key, { at: Date.now(), data })
    await saveRates(base, data)
    return data
  } catch {
    // sigue con la última tasa guardada
  }

  const stale: Rate[] = []
  for (const quote of quotes) {
    try {
      const found = await staleRate(base, quote)
      if (found) stale.push(found)
    } catch {
      // sin base disponible: se ignora y se corta abajo si no hay nada
    }
  }
  if (stale.length) return stale

  throw new Error(`No hay tasa para ${base}/${quotes.join(',')}`)
}

// cuántas unidades de "to" vale 1 unidad de "from"
export async function getRate(from: string, to: string) {
  const [found] = await fetchRates(from, [to])
  if (!found) throw new Error(`No hay tasa para ${from}/${to}`)
  return found
}

// todas las tasas desde una moneda base, como { EUR: 0.92, GBP: 0.77 }
export async function getRates(base: string, quotes: string[]) {
  const data = await fetchRates(base, quotes)
  const rates: Record<string, number> = {}
  for (const r of data) rates[r.quote] = r.rate

  // segunda fuente, solo para mostrar al lado: no cambia la tasa aplicada
  // shortcut: se pide en cada GET /api/rates (la principal sí está cacheada), cachear si molesta
  const source = data[0]?.source ?? null
  const alternativas: Record<string, { rate: number; source: RateSource }> = {}
  if (source === 'CurrencyFreaks' || source === 'Frankfurter') {
    try {
      const otra =
        source === 'CurrencyFreaks'
          ? await fetchFrankfurter(base, quotes)
          : await fetchCurrencyFreaks(base, quotes)
      for (const r of otra) alternativas[r.quote] = { rate: r.rate, source: r.source }
    } catch {
      // si la segunda fuente falla, se muestra solo la principal
    }
  }

  return {
    base,
    date: data[0]?.date ?? null,
    source,
    rates,
    alternativas,
  }
}
