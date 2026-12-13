import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses'

let sesClient: SESClient | null = null

function getSesClient(): SESClient | null {
  const region = process.env.AWS_REGION?.trim()
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim()
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim()

  if (!region || !accessKeyId || !secretAccessKey) {
    return null
  }

  if (!sesClient) {
    sesClient = new SESClient({
      region,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
    })
  }

  return sesClient
}

export async function sendVerificationEmail(params: {
  to: string
  name: string
  code: string
}): Promise<void> {
  const fromEmail = process.env.SES_FROM_EMAIL?.trim()
  const client = getSesClient()

  if (!client || !fromEmail) {
    console.warn(
      `[SES] Variables de entorno incompletas (AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, SES_FROM_EMAIL). Código de verificación para ${params.to}: ${params.code}`,
    )
    return
  }

  const command = new SendEmailCommand({
    Source: fromEmail,
    Destination: {
      ToAddresses: [params.to],
    },
    Message: {
      Subject: {
        Charset: 'UTF-8',
        Data: 'MonVia · Verificá tu correo electrónico',
      },
      Body: {
        Text: {
          Charset: 'UTF-8',
          Data: [
            `Hola ${params.name},`,
            '',
            'Gracias por registrarte en MonVia.',
            `Tu código de verificación es: ${params.code}`,
            '',
            'Este código vence en 15 minutos. Si no solicitaste esta cuenta, podés ignorar este mensaje.',
          ].join('\n'),
        },
      },
    },
  })

  await client.send(command)
}