import { createHmac, timingSafeEqual } from 'crypto'

/**
 * Assinatura dos webhooks da Orkesio (padrao Standard Webhooks):
 * HMAC-SHA256 em base64 de "<Webhook-Id>.<Webhook-Timestamp>.<corpo cru>", com a chave = base64 depois de "whsec_".
 * Header Webhook-Signature traz "v1,<assinatura>" (pode vir mais de uma, separadas por espaco).
 */
export function verifyOrkesioSignature(
  secret: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  rawBody: string,
  opts: { toleranceSec?: number; nowSec?: number } = {},
): { ok: true } | { ok: false; reason: string } {
  const { id, timestamp, signature } = headers
  if (!secret.startsWith('whsec_')) return { ok: false, reason: 'segredo invalido' }
  if (!id || !timestamp || !signature) return { ok: false, reason: 'cabecalhos ausentes' }
  const ts = Number(timestamp)
  if (!Number.isFinite(ts)) return { ok: false, reason: 'timestamp invalido' }
  const tolerance = opts.toleranceSec ?? 300
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000)
  if (tolerance > 0 && Math.abs(now - ts) > tolerance) return { ok: false, reason: 'timestamp fora da janela' }
  const key = Buffer.from(secret.slice('whsec_'.length), 'base64')
  const expected = Buffer.from(createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`).digest('base64'))
  for (const part of signature.split(' ')) {
    const [ver, sig] = part.split(',')
    if (ver !== 'v1' || !sig) continue
    const got = Buffer.from(sig)
    if (got.length === expected.length && timingSafeEqual(got, expected)) return { ok: true }
  }
  return { ok: false, reason: 'assinatura nao confere' }
}
