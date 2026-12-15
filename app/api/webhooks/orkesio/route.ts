import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { verifyOrkesioSignature } from '@/lib/orkesio/signature'

export const dynamic = 'force-dynamic'

/**
 * Webhook NOVO da Orkesio (formato assinado), em paralelo ao webhook antigo da uazapi.
 * FASE 1 = SO OBSERVA: confere a assinatura e grava em system_logs o que chegou, sem dado de pessoa
 * (sem telefone, nome ou texto). Nao cria conversa, nao grava mensagem, nao aciona SDR nem automacao.
 * O atendimento continua 100% pelo webhook antigo ate a migracao ser validada.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.ORKESIO_WEBHOOK_SECRET
  if (!secret) return NextResponse.json({ error: 'ORKESIO_WEBHOOK_SECRET nao configurado' }, { status: 503 })

  const raw = await req.text()
  const v = verifyOrkesioSignature(secret, {
    id: req.headers.get('webhook-id'),
    timestamp: req.headers.get('webhook-timestamp'),
    signature: req.headers.get('webhook-signature'),
  }, raw)
  if (!v.ok) return NextResponse.json({ error: v.reason }, { status: 401 })

  let ev: Record<string, any> = {}
  try { ev = JSON.parse(raw) } catch { return NextResponse.json({ ok: true }) }

  const type = String(ev.type ?? '')
  const msg = ev.data?.message ?? null
  const ref = msg?.referral ?? null
  const payload: Record<string, unknown> = {
    event_id: ev.id ?? null,
    type,
    inbox: ev.inbox ? { id: ev.inbox.id ?? null, name: ev.inbox.name ?? null, channel: ev.inbox.channel ?? null } : null,
  }
  if (msg) {
    payload.message = {
      id: msg.id ?? null,
      direction: msg.direction ?? null,
      category: msg.category ?? null,
      type: msg.type ?? null,
      sent_at: msg.sent_at ?? null,
      chat_type: ev.data?.chat?.type ?? null,
    }
    // anuncio de origem: so os campos do anuncio, e o codigo do clique so como presente/ausente
    payload.referral = ref ? {
      source_type: ref.source_type ?? null,
      source_id: ref.source_id ?? null,
      headline: ref.headline ?? null,
      media_type: ref.media_type ?? null,
      has_ctwa_clid: Boolean(ref.ctwa_clid),
      fields: Object.keys(ref),
    } : null
  }
  if (type.startsWith('history.')) {
    payload.history = {
      request_id: ev.data?.request_id ?? null,
      chunk: ev.data?.chunk ?? null,
      messages: Array.isArray(ev.data?.messages) ? ev.data.messages.length : null,
      chats: Array.isArray(ev.data?.chats) ? ev.data.chats.length : null,
      status: ev.data?.status ?? null,
      counts: ev.data?.counts ?? null,
    }
  }

  try {
    await createServiceClient().from('system_logs').insert({
      type: 'webhook',
      severity: 'info',
      company_id: null,
      message: `orkesio:${type}`,
      payload,
    })
  } catch {
    // observacao nao pode derrubar a entrega: responde 200 mesmo se o log falhar
  }
  return NextResponse.json({ ok: true })
}
