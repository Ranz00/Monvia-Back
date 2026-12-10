import 'dotenv/config'
import { readFile } from 'node:fs/promises'
import { pool } from './pool.js'

// crea las tablas y carga las monedas: npm run db:init
// se puede correr varias veces, el schema usa IF NOT EXISTS y el seed ON CONFLICT
const schema = await readFile(new URL('../../sql/schema.sql', import.meta.url), 'utf8')
const seed = await readFile(new URL('../../sql/seed.sql', import.meta.url), 'utf8')

try {
  await pool.query(schema)
  await pool.query(seed)
  console.log('Base de datos lista')
} catch (err) {
  console.error('No se pudo inicializar la base de datos:', err)
  process.exitCode = 1
} finally {
  await pool.end()
}
