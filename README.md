# MonVia API

API de MonVia, una billetera multi-moneda para viajeros. Los usuarios se registran, inician sesión y operan con saldos simulados en USD, EUR, GBP y BTC.

## Stack

- Node y Express 5 con TypeScript
- PostgreSQL con `pg`
- JWT para las sesiones y bcryptjs para las contraseñas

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

El script se puede correr más de una vez. Crea las tablas con `IF NOT EXISTS` y las monedas con `ON CONFLICT DO NOTHING`, así que no borra datos.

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

## Scripts

| Comando | Qué hace |
| --- | --- |
| `npm run dev` | servidor con recarga automática |
| `npm run build` | compila a `dist/` |
| `npm start` | ejecuta la versión compilada |
| `npm run db:init` | crea las tablas y carga las monedas |

## Endpoints

| Método | Ruta | Auth | Descripción |
| --- | --- | --- | --- |
| GET | `/api/health` | no | estado del servicio y de la base |
| POST | `/api/auth/register` | no | crea el usuario, su wallet y los saldos en cero |
| POST | `/api/auth/login` | no | devuelve token y usuario |
| GET | `/api/wallet/me` | sí | usuario con sus saldos |
| GET | `/api/wallet/transactions` | sí | movimientos del usuario |
| POST | `/api/wallet/deposit` | sí | ingresa fondos |
| POST | `/api/wallet/swap` | sí | intercambia entre monedas |
| GET | `/api/currencies` | no | monedas disponibles |
| GET | `/api/rates` | no | cotizaciones |
| GET | `/api/rates/:from/:to` | no | cotización entre dos monedas |
| POST | `/api/wallet/transfer` | sí | transfiere fondos a otro usuario |

Las rutas protegidas esperan el header `Authorization: Bearer <token>`. El token vence a los 7 días.

Los errores vuelven como `{ "error": "mensaje" }` con 400, 401, 404, 409 o 500.

Registro de ejemplo:

```bash
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Ana","email":"ana@ejemplo.com","password":"12345678"}'
```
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
  routes/      auth, wallet y rates
  services/    lógica de cotizaciones
  errors.ts    errores HTTP
  index.ts     arranque del servidor
sql/
  schema.sql   tablas
  seed.sql     monedas iniciales
```

## Deploy

| Servicio | URL |
| --- | --- |
| API | https://monvia-back.onrender.com |
| Front | https://monvia-front.vercel.app |

La API corre en Render, junto a una base PostgreSQL del mismo proveedor. `DATABASE_URL` apunta a la URL externa de esa base y necesita `?sslmode=require` al final; `JWT_SECRET` va como variable del servicio.

## Equipo

- Back 1: base de datos, wallet y deploy
- Back 2: autenticación y documentación
- Front 1: dashboard
- Front 2: login, registro y sesión
