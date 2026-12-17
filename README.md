# MonVia API

API de MonVia, una billetera multi-moneda para viajeros. Los usuarios se registran, inician sesión y operan con saldos simulados en USD, EUR, GBP y BTC.

## Stack

- Node y Express 5 con TypeScript
- PostgreSQL con `pg`
- JWT para las sesiones y bcryptjs para las contraseñas
- AWS SES para el envío del código de verificación

## Requisitos

- Node 20 o superior
- PostgreSQL 14 o superior

## Puesta en marcha

```bash
npm install
cp .env.example .env
```

Completar `.env`:

```text
DATABASE_URL=postgresql://postgres:clave@localhost:5432/monvia
JWT_SECRET=texto largo y aleatorio
PORT=3000
```

`JWT_SECRET` es obligatorio: sin él el servidor no arranca, porque no podría firmar los tokens.

Crear la base y cargar las tablas:

```bash
createdb -U postgres monvia
npm run db:init
```

El script se puede correr más de una vez. Crea las tablas con `IF NOT EXISTS`, carga las monedas con `ON CONFLICT DO NOTHING` y crea la cuenta de sistema si falta, así que no borra datos.

Levantar la API:

```bash
npm run dev
```

Queda en `http://localhost:3000`. Para comprobar que responde:

```bash
curl http://localhost:3000/api/health
```

## Variables de entorno

| Variable | Uso |
| --- | --- |
| `DATABASE_URL` | conexión a PostgreSQL, con usuario, clave y base |
| `JWT_SECRET` | clave con la que se firman los tokens |
| `PORT` | puerto del servidor, 3000 por defecto |
| `AWS_REGION` | región de AWS SES |
| `AWS_ACCESS_KEY_ID` | credencial de AWS para SES |
| `AWS_SECRET_ACCESS_KEY` | clave de AWS para SES |
| `SES_FROM_EMAIL` | remitente verificado en SES |

Si faltan las variables de AWS/SES, el código de verificación no se envía por correo y solo queda en el log del servidor.

## Scripts

| Comando | Qué hace |
| --- | --- |
| `npm run dev` | servidor con recarga automática |
| `npm run build` | compila a `dist/` |
| `npm start` | ejecuta la versión compilada |
| `npm run db:init` | crea las tablas y carga las monedas |
| `npm test` | corre los tests con Vitest |

## Endpoints

| Método | Ruta | Auth | Descripción |
| --- | --- | --- | --- |
| GET | `/api/health` | no | estado del servicio y de la base |
| POST | `/api/auth/register` | no | crea el usuario, su wallet y los saldos en cero |
| POST | `/api/auth/login` | no | devuelve token y usuario |
| POST | `/api/auth/verify-email` | no | verifica el correo con el código recibido |
| POST | `/api/auth/resend-verification` | no | reenvía el código de verificación |
| GET | `/api/me` | sí | usuario con sus saldos |
| GET | `/api/transactions` | sí | movimientos del usuario |
| POST | `/api/deposit` | sí | ingresa fondos (acepta `Idempotency-Key`) |
| POST | `/api/swap` | sí | intercambia entre monedas (acepta `Idempotency-Key`) |
| POST | `/api/transfers` | sí | transfiere saldo a otro usuario por correo (acepta `Idempotency-Key`) |
| GET | `/api/currencies` | no | monedas disponibles |
| GET | `/api/rates` | no | cotizaciones (incluye `source`: CurrencyFreaks, Frankfurter o última guardada) |
| GET | `/api/rates/:from/:to` | no | cotización entre dos monedas (incluye `source`) |
| GET | `/api/transactions.csv` | sí | movimientos en CSV; filtros opcionales `currency`, `type`, `from`, `to` (aaaa-mm-dd) |
| GET | `/api/goals` | sí | metas de ahorro con lo ahorrado y el objetivo |
| POST | `/api/goals` | sí | crea una meta (`name`, `currency`, `targetAmount`) |
| DELETE | `/api/goals/:id` | sí | elimina una meta propia |
| GET | `/api/alerts` | sí | alertas de tasa; evalúa las pendientes con la cotización actual |
| POST | `/api/alerts` | sí | crea una alerta (`base`, `quote`, `direction`: `above`/`below`, `targetRate`) |
| DELETE | `/api/alerts/:id` | sí | elimina una alerta propia |

Las tasas se piden a CurrencyFreaks (Open Rates, gratuita y sin key) y, si falla, a Frankfurter. La última tasa de cada par se guarda en `exchange_rates` (caché en memoria de 60 minutos); si ambas fuentes fallan se usa la guardada (hasta 24 h en fiat y 2 h en BTC). Cada swap registra la fuente aplicada en `transactions.rate_source`.

Las alertas de tasa no tienen scheduler: se revisan cuando el usuario pide `GET /api/alerts` desde la página Alertas. El aviso queda en la misma página.

El ledger es de doble entrada: cada depósito y cada transferencia generan dos asientos que suman cero por moneda. La contraparte de los depósitos es una cuenta de sistema (`sistema@monvia.local`, `users.is_system = true`), cuyo saldo puede quedar negativo (`balances.allow_negative`); no puede iniciar sesión y sus asientos no aparecen en `/api/transactions` ni en el CSV. El swap mantiene sus dos asientos (uno por moneda).

`POST /api/deposit`, `/api/swap` y `/api/transfers` aceptan el header opcional `Idempotency-Key`: si se repite una clave ya usada por el mismo usuario, la API devuelve `200` con el resultado original y no vuelve a operar. El front manda una clave por operación y la reusa si se reintenta tras un corte de red.

Las rutas protegidas esperan el header `Authorization: Bearer <token>`. El token vence a los 7 días.

Los errores vuelven como `{ "error": "mensaje" }` con 400, 401, 404, 409, 502 o 500.

Registro de ejemplo:

```bash
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Ana","email":"ana@ejemplo.com","password":"12345678"}'
```

## Verificación de correo

El registro envía un código de 6 dígitos al correo indicado, válido por 15 minutos. Para confirmarlo:

```bash
curl -X POST http://localhost:3000/api/auth/verify-email \
  -H "Content-Type: application/json" \
  -d '{"email":"ana@ejemplo.com","code":"123456"}'
```

Para pedir un código nuevo: `POST /api/auth/resend-verification` con `{ "email" }`.

## Transferencias

`POST /api/transfers` recibe `{ "email", "currency", "amount" }` y responde `201` con `{ "transactionId", "currency", "amount", "to" }`.

- El destinatario tiene que estar registrado y no puede ser el mismo usuario.
- Se transfiere en la misma moneda y el monto se valida con los decimales de esa moneda.
- Si no hay saldo suficiente o los datos son inválidos responde `400`; si el correo no existe, `404`.

## Validaciones del registro

| Campo | Regla |
| --- | --- |
| `name` | 2 a 40 letras y espacios (admite tildes y ñ) |
| `email` | formato válido, máximo 120 caracteres |
| `password` | entre 8 y 72 caracteres |

Si no se cumplen, la API responde `400` con `{ "error": "mensaje" }`.

## CORS

Los orígenes permitidos se listan en `allowedOrigins`, en `src/index.ts`. Hoy son el front local (`http://localhost:5173`) y el de producción. Para probar desde otro dominio hay que agregarlo ahí.

La variable `CORS_ORIGIN` sigue en el `.env.example` pero el código no la lee.

## Estructura

```text
src/
  db/          conexión y script de inicialización
  middleware/  validación del token
  routes/      auth, wallet, rates, goals, alerts y export (CSV)
  services/    lógica de cotizaciones y envío de correo
  errors.ts    errores HTTP
  index.ts     arranque del servidor
sql/
  schema.sql   tablas
  seed.sql     monedas iniciales y cuenta de sistema
```

## Deploy

| Servicio | URL |
| --- | --- |
| API | https://monvia-back.onrender.com |
| Front | https://monvia-front.vercel.app |

La API corre en Render, junto a una base PostgreSQL del mismo proveedor. `DATABASE_URL` apunta a la URL externa de esa base y necesita `?sslmode=require&uselibpqcompat=true`; `JWT_SECRET` va como variable del servicio.

## Equipo

- Back 1: base de datos, wallet y deploy
- Back 2: autenticación y documentación
- Front 1: dashboard
- Front 2: login, registro y sesión
