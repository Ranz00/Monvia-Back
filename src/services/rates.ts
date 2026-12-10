// tasas de cambio de Frankfurter. Se usa la v2 porque la v1 no tiene BTC.
// Docs: https://frankfurter.dev
const API = 'https://api.frankfurter.dev/v2'

type FrankfurterRate = { date: string; base: string; quote: string; rate: number }

// guardamos cada respuesta 5 minutos para no llamar a la API en cada request
const CACHE_MS = 5 * 60 * 1000
const cache = new Map<string, { at: number; data: FrankfurterRate[] }>()

async function fetchRates(base: string, quotes: string[]) {
  const key = `${base}:${quotes.join(',')}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data

  const res = await fetch(`${API}/rates?base=${base}&quotes=${quotes.join(',')}`)
  if (!res.ok) throw new Error(`Frankfurter respondió ${res.status}`)

  const data = (await res.json()) as FrankfurterRate[]
  cache.set(key, { at: Date.now(), data })
  return data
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
  return { base, date: data[0]?.date ?? null, rates }
}
