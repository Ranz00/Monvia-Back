// error con código HTTP: el manejador de index.ts lo devuelve como { error }
export class HttpError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
