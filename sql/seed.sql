INSERT INTO currencies (code, name, type, decimals) VALUES
  ('USD', 'Dólar estadounidense', 'fiat',   2),
  ('EUR', 'Euro',                 'fiat',   2),
  ('GBP', 'Libra esterlina',      'fiat',   2),
  ('BTC', 'Bitcoin',              'crypto', 8)
ON CONFLICT (code) DO NOTHING;

-- cuenta de sistema: contraparte de los depósitos (no puede iniciar sesión)
INSERT INTO users (name, email, password_hash, email_verified, is_system)
VALUES ('Sistema MonVia', 'sistema@monvia.local', 'sin-acceso', true, true)
ON CONFLICT (email) DO NOTHING;

INSERT INTO wallets (user_id)
SELECT id FROM users WHERE is_system
ON CONFLICT (user_id) DO NOTHING;
