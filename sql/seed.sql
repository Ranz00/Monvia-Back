INSERT INTO currencies (code, name, type, decimals) VALUES
  ('USD', 'Dólar estadounidense', 'fiat',   2),
  ('EUR', 'Euro',                 'fiat',   2),
  ('GBP', 'Libra esterlina',      'fiat',   2),
  ('BTC', 'Bitcoin',              'crypto', 8)
ON CONFLICT (code) DO NOTHING;
