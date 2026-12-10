import { Pool, type PoolClient } from 'pg'

// una sola conexión compartida por toda la app
export const pool = new Pool({ connectionString: process.env.DATABASE_URL })

// corre varias consultas como una sola operación:
// si algo falla en el medio, se deshace todo (ROLLBACK) y el dinero no queda a medias
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}
