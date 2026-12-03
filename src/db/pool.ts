import { Pool } from 'pg'

// una sola conexión compartida por toda la app
export const pool = new Pool({ connectionString: process.env.DATABASE_URL })
