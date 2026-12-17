-- MonVia · Esquema base + verificación de correo
-- Los montos van en NUMERIC(38,18), nunca float: el dinero tiene que ser exacto.

CREATE TABLE IF NOT EXISTS users (
  id                      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name                    TEXT        NOT NULL,
  email                   TEXT        NOT NULL UNIQUE,
  password_hash           TEXT        NOT NULL,
  email_verified          BOOLEAN     NOT NULL DEFAULT false,
  verification_code       TEXT,
  verification_expires_at TIMESTAMPTZ,
  is_system               BOOLEAN     NOT NULL DEFAULT false,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS email_verified          BOOLEAN     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS verification_code       TEXT,
  ADD COLUMN IF NOT EXISTS verification_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_system               BOOLEAN     NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS currencies (
  code     TEXT     PRIMARY KEY,
  name     TEXT     NOT NULL,
  type     TEXT     NOT NULL CHECK (type IN ('fiat', 'crypto')),
  decimals SMALLINT NOT NULL CHECK (decimals BETWEEN 0 AND 18)
);

CREATE TABLE IF NOT EXISTS wallets (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS balances (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wallet_id      BIGINT         NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  currency_code  TEXT           NOT NULL REFERENCES currencies(code),
  amount         NUMERIC(38,18) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  allow_negative BOOLEAN        NOT NULL DEFAULT false,
  UNIQUE (wallet_id, currency_code)
);

-- cuenta de sistema (contraparte de los depósitos): solo sus saldos pueden quedar negativos
ALTER TABLE balances ADD COLUMN IF NOT EXISTS allow_negative BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE balances DROP CONSTRAINT IF EXISTS balances_amount_check;
ALTER TABLE balances ADD CONSTRAINT balances_amount_check
  CHECK (amount >= 0 OR allow_negative);

CREATE TABLE IF NOT EXISTS transactions (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         BIGINT      NOT NULL REFERENCES users(id),
  type            TEXT        NOT NULL CHECK (type IN ('deposit', 'buy', 'sell', 'swap', 'transfer')),
  status          TEXT        NOT NULL DEFAULT 'completed'
                  CHECK (status IN ('pending', 'completed', 'failed')),
  idempotency_key TEXT        UNIQUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transaction_id BIGINT         NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  balance_id     BIGINT         NOT NULL REFERENCES balances(id),
  currency_code  TEXT           NOT NULL REFERENCES currencies(code),
  amount         NUMERIC(38,18) NOT NULL,
  entry_kind     TEXT           NOT NULL DEFAULT 'principal'
                 CHECK (entry_kind IN ('principal', 'fee')),
  rate_applied   NUMERIC(38,18)
);

CREATE INDEX IF NOT EXISTS idx_balances_wallet    ON balances(wallet_id);
CREATE INDEX IF NOT EXISTS idx_ledger_transaction ON ledger_entries(transaction_id);
CREATE INDEX IF NOT EXISTS idx_transactions_user  ON transactions(user_id, created_at DESC);

-- habilita el tipo 'transfer' en bases existentes (idempotente)
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_type_check;
ALTER TABLE transactions ADD CONSTRAINT transactions_type_check
  CHECK (type IN ('deposit', 'buy', 'sell', 'swap', 'transfer'));

-- fuente de la tasa aplicada en la operación (CurrencyFreaks, Frankfurter o última guardada)
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS rate_source TEXT;

-- última tasa guardada de cada par: respaldo si las dos fuentes fallan
CREATE TABLE IF NOT EXISTS exchange_rates (
  base       TEXT           NOT NULL REFERENCES currencies(code),
  quote      TEXT           NOT NULL REFERENCES currencies(code),
  rate       NUMERIC(38,18) NOT NULL CHECK (rate > 0),
  source     TEXT           NOT NULL,
  fetched_at TIMESTAMPTZ    NOT NULL DEFAULT now(),
  PRIMARY KEY (base, quote)
);

-- metas de ahorro: el avance se calcula con el saldo actual de la moneda
CREATE TABLE IF NOT EXISTS savings_goals (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       BIGINT         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          TEXT           NOT NULL,
  currency_code TEXT           NOT NULL REFERENCES currencies(code),
  target_amount NUMERIC(38,18) NOT NULL CHECK (target_amount > 0),
  created_at    TIMESTAMPTZ    NOT NULL DEFAULT now()
);

-- alertas de tasa: se evalúan al consultar /api/alerts (no hay scheduler)
CREATE TABLE IF NOT EXISTS rate_alerts (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id        BIGINT         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  base           TEXT           NOT NULL REFERENCES currencies(code),
  quote          TEXT           NOT NULL REFERENCES currencies(code),
  direction      TEXT           NOT NULL CHECK (direction IN ('above', 'below')),
  target_rate    NUMERIC(38,18) NOT NULL CHECK (target_rate > 0),
  triggered_at   TIMESTAMPTZ,
  triggered_rate NUMERIC(38,18),
  created_at     TIMESTAMPTZ    NOT NULL DEFAULT now()
);