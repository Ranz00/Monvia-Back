import bcrypt from "bcrypt";
import { pool } from "./db.js";

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
}

export interface RegisterResult {
  userId: number;
  name: string;
  email: string;
  walletId: number;
}

export async function registerUser(input: RegisterInput): Promise<RegisterResult> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(input.password, 10);

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const userResult = await client.query<{ id: number; name: string; email: string }>(
      `INSERT INTO users (name, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, name, email`,
      [input.name.trim(), normalizedEmail, passwordHash]
    );

    const user = userResult.rows[0];

    const walletResult = await client.query<{ id: number }>(
      `INSERT INTO wallets (user_id)
       VALUES ($1)
       RETURNING id`,
      [user.id]
    );

    const walletId = walletResult.rows[0].id;

    await client.query(
      `INSERT INTO wallet_balances (wallet_id, currency, balance)
       VALUES ($1, 'USD', 0.00), ($1, 'EUR', 0.00)`,
      [walletId]
    );

    await client.query(
      `INSERT INTO ledger_entries (wallet_id, currency, amount, entry_type, description)
       VALUES ($1, 'USD', 0.00, 'INIT', 'Billetera inicializada para viajero')`,
      [walletId]
    );

    await client.query("COMMIT");

    return {
      userId: user.id,
      name: user.name,
      email: user.email,
      walletId,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}