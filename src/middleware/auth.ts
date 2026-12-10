import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'

// se lee en cada uso para que dotenv ya haya cargado el .env
function secret() {
  return process.env.JWT_SECRET ?? ''
}

export function createToken(userId: number) {
  return jwt.sign({ id: userId }, secret(), { expiresIn: '7d' })
}

// protege una ruta: el id del usuario logueado queda en res.locals.userId
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''

  try {
    const payload = jwt.verify(token, secret()) as { id: number }
    res.locals.userId = payload.id
    next()
  } catch {
    res.status(401).json({ error: 'Sesión inválida o vencida' })
  }
}
