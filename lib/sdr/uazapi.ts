/**
 * Cliente uazapi : abstrai todas as chamadas HTTP para a API da uazapi.
 * Cada instância recebe sua própria URL base + token (isolamento por empresa).
 */

export interface UazapiConfig {
  instanceUrl: string  // ex: https://nexioai.uazapi.com
  token: string
}

export interface UazapiInstance {
  name: string
  token: string
  status: 'disconnected' | 'connecting' | 'connected'
  qrcode?: string
  pairingCode?: string
  phone?: string
}

export interface UazapiSendTextParams {
  number: string
  text: string
  delay?: number
  readchat?: boolean
  replyid?: string
}

export interface UazapiSendMediaParams {
  number: string
  type: 'image' | 'video' | 'document' | 'audio' | 'ptt' | 'myaudio' | 'ptv' | 'sticker'
  file: string
  text?: string
  docName?: string
  delay?: number
  viewOnce?: boolean
}

export interface UazapiSendMenuParams {
  number: string
  type: 'button' | 'list' | 'poll' | 'carousel'
  text: string
  choices: string[]
  selectableCount?: number
}

export interface UazapiCarouselItem {
  text: string
  image?: string
  buttons?: string[]
}

export interface UazapiSendCarouselParams {
  number: string
  text: string
  carousel: UazapiCarouselItem[]
}

export interface UazapiSendLocationParams {
  number: string
  name: string
  address: string
  latitude: number
  longitude: number
}

export type StepTipoMensagem =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'ptt'
  | 'document'
  | 'menu'
  | 'carousel'
  | 'location'
  | 'sticker'
  | 'agendamento'
  | 'sentiment'
  | 'goal'
  | 'sub_flow'
  | 'wait_event'
  | 'pos_condicao'
  | 'gerar_cobranca'
  | 'aguardar_pagamento'

export interface ButtonAction {
  status?: string         // mover lead para este status
  schedule_days?: number  // reagendar remarketing em N dias
  stop_sequence?: boolean // desativar a sequência deste lead
}

export interface StepMediaConfig {
  file?: string
  text?: string
  docName?: string
  viewOnce?: boolean
  menuType?: 'button' | 'list' | 'poll'
  choices?: string[]
  selectableCount?: number
  button_actions?: Record<string, ButtonAction>
  carousel?: UazapiCarouselItem[]
  name?: string
  address?: string
  latitude?: number
  longitude?: number
  blocos?: any[] | null
  duracao?: number
  mensagemInicial?: string
  subSequenceId?: string
  event?: string
  pattern?: string
  offset_unit?: 'days' | 'hours' | 'minutes'
}

export interface UazapiWebhookMessage {
  BaseUrl: string
  EventType: string
  instanceName: string
  owner: string
  token: string
  chat: {
    phone: string
    wa_chatid: string
    wa_lastMessageTextVote: string
    wa_lastMessageType: string
    wa_contactName: string
    wa_name: string
    /** etiquetas do WhatsApp Business no chat (formato a confirmar em payload real) */
    wa_label?: string[] | string
    id?: string
    image?: string
    imagePreview?: string
  }
  message: {
    id: string
    messageid: string
    fromMe: boolean
    senderName: string
    text: string
    content?: {
      mimetype?: string
      // Confirmado em payload de produção (2026-09-02) : título/headline do
      // criativo do anúncio, presente junto com contextInfo quando a
      // mensagem veio de um clique CTWA. Não precisa de nenhuma chamada
      // extra pra Meta pra usar isso, já vem pronto no payload.
      title?: string
      // Campo real confirmado em payload de produção (2026-09-02, via
      // system_logs type=debug_ctwa_uazapi) : o suporte oficial da uazapi já
      // tinha avisado que o contato da comunidade podia estar desatualizado,
      // e estava — o campo de verdade é ctwaPayload (base64 opaco), não
      // ctwaClid. Mantidos os campos antigos como fallback, sem custo.
      contextInfo?: {
        // Achado ao vivo (Rodrigo, 2026-09-15) : sourceID/thumbnailURL/body
        // já vinham prontos no payload de produção desde sempre, só nunca
        // tinham sido lidos -- extractCtwaReferral só usava ctwaClid/title.
        // Confirmado contra system_logs type=debug_ctwa_uazapi reais : o
        // sourceID bate exato com o ad_id do gerenciador de anúncios.
        externalAdReply?: {
          ctwaClid?: string
          ctwa_clid?: string
          sourceID?: string      // ad ID real, confirmado em produção
          title?: string
          body?: string
          thumbnailURL?: string  // CDN da Meta, expira (link assinado)
          sourceURL?: string
          mediaURL?: string
        }
        ctwaClid?: string
        ctwa_clid?: string
        ctwaPayload?: string    // bloco base64 (~570 caracteres), NÃO é o ctwa_clid que a Meta aceita: o certo é externalAdReply.ctwaClid
        conversionData?: string // confirmado em produção : blob similar a ctwaPayload, fallback
        ctwaSignals?: string    // ex: "all,all"
        entryPointConversionSource?: string // ex: "ctwa_ad"
        entryPointConversionApp?: string    // ex: "instagram"
      }
      // Achado ao vivo (Rodrigo, 2026-09-17, lead Rodrigo/teste) : resposta
      // de botão do WhatsApp nunca era lida em lugar nenhum -- extractText
      // (engine.ts) só olhava msg.text/conversation/extendedTextMessage/body,
      // nenhum deles existe numa resposta de clique em botão. A mensagem
      // ficava com texto vazio e era descartada silenciosamente ("texto
      // vazio e não é mídia"), fazendo qualquer nó de Condição baseado em
      // resposta_botao nunca detectar o clique, pra lead real ou em teste.
      // CONFIRMADO contra payload real de produção (system_logs
      // type=debug_texto_vazio_uazapi, 2026-09-17 16:54) : selectedDisplayText
      // fica direto aqui em content, não aninhado num sub-objeto tipo
      // buttonsResponseMessage/templateButtonReplyMessage (esses não existem
      // no payload real da uazapi, primeira tentativa via convenção Baileys
      // padrão estava um nível errado).
      selectedID?: string
      selectedIndex?: number
      selectedDisplayText?: string  // texto visível do botão : "Sim, bora"
      listResponseMessage?: { title?: string; singleSelectReply?: { selectedRowId?: string } }
    }
    // Campo de conveniência da própria uazapi : CONFIRMADO em payload real
    // (2026-09-17) que carrega o texto visível do botão clicado ("Sim,
    // bora"), igual message.vote e content.selectedDisplayText -- os três
    // batem com o mesmo valor no mesmo evento real.
    buttonOrListid?: string
    // Confirmado no mesmo payload real (2026-09-17) : campo top-level com o
    // texto visível do botão clicado, mais simples que os outros dois.
    vote?: string
    messageTimestamp: number
    messageType: string
    referral?: {
      sourceUrl?: string
      sourceType?: string
      sourceId?: string   // ad ID
      headline?: string   // título do criativo
      body?: string
      ctwaClid?: string   // click ID para CAPI
      thumbnailUrl?: string
    }
  }
}

/**
 * Extrai o identificador de atribuição CTWA do payload uazapi. Prioriza
 * externalAdReply.ctwaClid, o clique de verdade, que a Meta aceita no CAPI.
 * ctwaPayload/conversionData são outro bloco base64, só último recurso.
 */
export function extractCtwaReferral(msg: UazapiWebhookMessage['message'] | undefined | null): {
  ctwaClid: string | null
  sourceApp: string | null
  title: string | null
  adId: string | null
  thumbnailUrl: string | null
  body: string | null
} | null {
  const ctx = msg?.content?.contextInfo
  if (!ctx) return null

  // O clique de verdade (ex.: "AfiUYt2wI41-podsXp...", ~140 caracteres) vem em externalAdReply.ctwaClid em todo payload
  // real. ctwaPayload/conversionData são outro bloco base64 (~570 caracteres): a Meta recusa como ctwa_clid
  // (erro 2804087, conferido em 2026-09-25 com as vendas da Grupo Venda). Ficam só como último recurso.
  const ctwaClid =
    ctx.externalAdReply?.ctwaClid ??
    ctx.externalAdReply?.ctwa_clid ??
    ctx.ctwaClid ??
    ctx.ctwa_clid ??
    ctx.ctwaPayload ??
    ctx.conversionData ??
    null

  const isCtwa = !!ctwaClid || ctx.entryPointConversionSource === 'ctwa_ad'
  if (!isCtwa) return null

  // Título/headline do criativo : sobe junto com content.title (irmão de
  // contextInfo, não dentro dele), confirmado em payload real de produção.
  const title = msg?.content?.title?.trim() || ctx.externalAdReply?.title?.trim() || null

  // Achado ao vivo (Rodrigo, 2026-09-15) : sourceID (ad_id real) e
  // thumbnailURL já vinham prontos dentro de externalAdReply em todo payload
  // real de produção, só nunca foram lidos -- attribution_events.ad_id
  // ficava sempre null pro canal uazapi, forçando gambiarra de match por
  // texto de headline pra identificar qual anúncio gerou o lead.
  const adId = ctx.externalAdReply?.sourceID?.trim() || null
  const thumbnailUrl = ctx.externalAdReply?.thumbnailURL?.trim() || null
  const body = ctx.externalAdReply?.body?.trim() || null

  return { ctwaClid, sourceApp: ctx.entryPointConversionApp ?? null, title, adId, thumbnailUrl, body }
}

/**
 * WhatsApp Business em telefone FIXO (ex.: 44 3028-4511) chega com 12 dígitos, e o normalizePhone põe o 9 de
 * celular (5544930284511), número que não existe no WhatsApp. Caso real 17/11/2026 (Paraná Celular, conversa
 * 1153): o SDR respondeu e a uazapi devolveu "is not on WhatsApp". Se o envio falhar só por isso e o número tem
 * o 9 inserido, tenta de novo sem ele. Não mexe na normalização (que identifica a conversa).
 */
async function comNumeroFixo<T>(number: string, enviar: (n: string) => Promise<T>): Promise<T> {
  try {
    return await enviar(number)
  } catch (err: any) {
    const digitos = (number ?? '').replace(/\D/g, '')
    if (!/not on WhatsApp/i.test(err?.message ?? '') || !/^55\d{2}9\d{8}$/.test(digitos)) throw err
    return enviar(digitos.slice(0, 4) + digitos.slice(5))
  }
}

export class UazapiClient {
  private baseUrl: string
  private token: string

  constructor(config: UazapiConfig) {
    this.baseUrl = config.instanceUrl.replace(/\/$/, '')
    this.token = config.token
  }

  private async request<T>(
    path: string,
    options: RequestInit = {}
  ): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        token: this.token,
        ...options.headers,
      },
    })

    if (!res.ok) {
      const text = await res.text().catch(() => res.statusText)
      throw new Error(`uazapi ${path} → ${res.status}: ${text}`)
    }

    return res.json() as Promise<T>
  }

  // ─── Instância ────────────────────────────────────────────

  async getStatus(): Promise<{
    status: 'disconnected' | 'connecting' | 'connected'
    qrcode?: string
    pairingCode?: string
    phone?: string
  }> {
    const raw: any = await this.request('/instance/status')
    return normalizeInstanceResponse(raw)
  }

  /** Verifica se um ou mais números têm WhatsApp ativo. Usado na extração
   * de leads antes de tentar abordar (evita gastar disparo com número morto). */
  // Campo de existência confirmado na doc oficial : isInWhatsapp (não "exists").
  async checkWhatsapp(numbers: string[]): Promise<{ query: string; isInWhatsapp: boolean; jid?: string; verifiedName?: string }[]> {
    const raw: any = await this.request('/chat/check', {
      method: 'POST',
      body: JSON.stringify({ numbers }),
    })
    return Array.isArray(raw) ? raw : raw?.data ?? []
  }

  async connect(phone?: string): Promise<{
    qrcode?: string
    pairingCode?: string
    status: string
  }> {
    const raw: any = await this.request('/instance/connect', {
      method: 'POST',
      body: JSON.stringify(phone ? { phone } : {}),
    })
    return normalizeInstanceResponse(raw)
  }

  async disconnect(): Promise<void> {
    await this.request('/instance/disconnect', { method: 'POST', body: '{}' })
  }

  // ─── Mensagens ────────────────────────────────────────────

  async sendText(params: UazapiSendTextParams): Promise<{ id: string }> {
    return comNumeroFixo(params.number, (number) =>
      this.request('/send/text', { method: 'POST', body: JSON.stringify({ ...params, number }) })
    )
  }

  async sendMedia(params: UazapiSendMediaParams): Promise<{ id: string }> {
    return comNumeroFixo(params.number, (number) =>
      this.request('/send/media', { method: 'POST', body: JSON.stringify({ ...params, number }) })
    )
  }

  /** Contatos salvos na agenda do celular conectado. */
  async listContacts(): Promise<unknown> {
    return this.request('/contacts?contactScope=address_book', { method: 'GET' })
  }

  /** Conversas do aparelho (com wa_label = etiquetas do WhatsApp Business), paginado. */
  async findChats(limit = 1000, offset = 0): Promise<unknown> {
    return this.request('/chat/find', { method: 'POST', body: JSON.stringify({ limit, offset }) })
  }

  /** Etiquetas do WhatsApp Business da instancia. */
  async listLabels(): Promise<unknown> {
    return this.request('/labels', { method: 'GET' })
  }

  async markRead(messageId: string | string[]): Promise<void> {
    await this.request('/message/markread', {
      method: 'POST',
      body: JSON.stringify({ id: Array.isArray(messageId) ? messageId : [messageId] }),
    })
  }

  async downloadMedia(messageId: string): Promise<{ base64Data: string; mimetype: string }> {
    return this.request('/message/download', {
      method: 'POST',
      body: JSON.stringify({ id: messageId, return_base64: true }),
    })
  }

  async blockContact(number: string): Promise<void> {
    await this.request('/chat/block', {
      method: 'POST',
      body: JSON.stringify({ number, block: true }),
    })
  }

  async sendPresence(number: string, presence: 'composing' | 'recording' | 'paused', delay?: number): Promise<void> {
    await this.request('/message/presence', {
      method: 'POST',
      body: JSON.stringify({ number, presence, delay }),
    })
  }

  async reactToMessage(number: string, messageId: string, emoji: string): Promise<void> {
    await this.request('/message/react', {
      method: 'POST',
      body: JSON.stringify({ number, text: emoji, id: messageId }),
    })
  }

  async deleteMessage(messageId: string): Promise<void> {
    await this.request('/message/delete', {
      method: 'POST',
      body: JSON.stringify({ id: messageId }),
    })
  }

  async editMessage(messageId: string, text: string): Promise<void> {
    await this.request('/message/edit', {
      method: 'POST',
      body: JSON.stringify({ id: messageId, text }),
    })
  }

  async pinMessage(messageId: string, pin: boolean, duration = 7): Promise<void> {
    await this.request('/message/pin', {
      method: 'POST',
      body: JSON.stringify({ id: messageId, pin, duration }),
    })
  }

  async sendMenu(params: UazapiSendMenuParams): Promise<{ id: string }> {
    return this.request('/send/menu', {
      method: 'POST',
      body: JSON.stringify(params),
    })
  }

  async sendCarousel(params: UazapiSendCarouselParams): Promise<{ id: string }> {
    return this.request('/send/carousel', {
      method: 'POST',
      body: JSON.stringify(params),
    })
  }

  async sendLocation(params: UazapiSendLocationParams): Promise<{ id: string }> {
    return this.request('/send/location', {
      method: 'POST',
      body: JSON.stringify(params),
    })
  }

  // ─── Webhook ─────────────────────────────────────────────

  async setWebhook(url: string): Promise<void> {
    await this.request('/webhook', {
      method: 'POST',
      body: JSON.stringify({
        url,
        enabled: true,
        events: ['messages', 'connection', 'messages_update'],
        excludeMessages: ['wasSentByApi'], // evita loop: mensagens enviadas pela API não disparam webhook
      }),
    })
  }

  async getWebhook(): Promise<any> {
    return this.request('/webhook')
  }
}

// ─── Factory por empresa ──────────────────────────────────

export function createUazapiClient(instanceUrl: string, token: string): UazapiClient {
  return new UazapiClient({ instanceUrl, token })
}

// ─── Normalização de resposta UAZapi ─────────────────────
// UAZapi pode retornar status como "open"/"close"/"connecting" e
// qrcode em vários campos diferentes dependendo da versão.

function normalizeStatus(raw: unknown): 'connected' | 'connecting' | 'disconnected' {
  if (!raw || typeof raw !== 'string') return 'disconnected'
  const s = raw.toLowerCase()
  if (s === 'open' || s === 'connected' || s === 'authenticated') return 'connected'
  if (s === 'connecting' || s === 'qr' || s === 'pairing') return 'connecting'
  return 'disconnected'
}

function normalizeInstanceResponse(raw: any) {
  // instance.status tem prioridade : raw.status pode ser um objeto { connected, loggedIn, jid }
  const statusStr =
    raw?.instance?.status ||
    raw?.state ||
    (typeof raw?.status === 'string' ? raw.status : null)

  const status = normalizeStatus(statusStr)

  // qrcode dentro de instance (formato real da UAZapi)
  const qrcode =
    raw?.instance?.qrcode ||
    raw?.qrcode ||
    raw?.qr_code ||
    raw?.qr ||
    raw?.base64 ||
    null

  const pairingCode =
    raw?.instance?.paircode ||
    raw?.pairingCode ||
    raw?.paircode ||
    raw?.pairing_code ||
    null

  // jid pode estar em raw.status.jid (GET /instance/status) ou raw.jid (connect)
  const jid =
    raw?.status?.jid ||
    raw?.jid ||
    raw?.instance?.jid ||
    null

  const phone = jid
    ? jid.replace('@s.whatsapp.net', '')
    : raw?.phone || raw?.number || raw?.instance?.phone || null

  return { status, qrcode, pairingCode, phone }
}

// ─── Helpers ─────────────────────────────────────────────

/** Normaliza número BR para formato uazapi (apenas dígitos, com DDI 55 e dígito 9 só em celular).
 * Telefone FIXO (8 dígitos começando em 2 a 5, ex.: 44 3028-4511) fica sem o 9: WhatsApp Business em fixo
 * existe, e com o 9 o número não existe no WhatsApp (caso real 17/11/2026, Paraná Celular). */
export function normalizePhone(raw: string): string {
  let n = raw.replace('@s.whatsapp.net', '').replace(/\D/g, '')
  if (!n.startsWith('55')) n = '55' + n
  if (n.length === 12 && !isTelefoneFixo(n)) n = n.slice(0, 4) + '9' + n.slice(4)
  return n
}

/** 55 + DDD + 8 dígitos começando em 2, 3, 4 ou 5 = fixo (celular de 8 dígitos começava em 6 a 9). */
export function isTelefoneFixo(n: string): boolean {
  return /^55\d{2}[2-5]\d{7}$/.test(n)
}

/** Despacha mensagem rica de um step de follow-up */
export async function sendRichStep(
  client: UazapiClient,
  number: string,
  tipo: StepTipoMensagem,
  mensagem: string,
  media?: StepMediaConfig
): Promise<void> {
  switch (tipo) {
    case 'text':
      await client.sendText({ number, text: mensagem })
      break

    case 'image':
    case 'video':
    case 'document':
    case 'audio':
    case 'ptt':
    case 'sticker':
      if (!media?.file) throw new Error(`sendRichStep: tipo ${tipo} requer media.file`)
      await client.sendMedia({
        number,
        type: tipo,
        file: media.file,
        text: tipo !== 'sticker' ? media.text : undefined,
        docName: media.docName,
        viewOnce: media.viewOnce,
      })
      break

    case 'menu':
      if (!media?.choices?.length) throw new Error('sendRichStep: menu requer media.choices')
      await client.sendMenu({
        number,
        type: media.menuType ?? 'button',
        text: mensagem,
        choices: media.choices,
        selectableCount: media.selectableCount,
      })
      break

    case 'carousel':
      if (!media?.carousel?.length) throw new Error('sendRichStep: carousel requer media.carousel')
      await client.sendCarousel({ number, text: mensagem, carousel: media.carousel })
      break

    case 'location':
      if (media?.latitude == null || media?.longitude == null)
        throw new Error('sendRichStep: location requer latitude e longitude')
      await client.sendLocation({
        number,
        name: media.name ?? mensagem,
        address: media.address ?? '',
        latitude: media.latitude,
        longitude: media.longitude,
      })
      break

    default:
      await client.sendText({ number, text: mensagem })
  }
}

/** Detecta tipo de mensagem do payload uazapi */
export function detectMessageType(msg: UazapiWebhookMessage['message']): 'text' | 'audio' | 'image' | 'document' | 'video' | 'button' | 'unknown' {
  const mime = msg.content?.mimetype ?? ''
  if (mime.startsWith('audio')) return 'audio'
  if (mime.startsWith('image')) return 'image'
  if (mime === 'application/pdf') return 'document'
  if (mime.startsWith('video')) return 'video'
  if (msg.text) return 'text'
  // Achado ao vivo (Rodrigo, 2026-09-17) : resposta de clique em botão/lista
  // não tem msg.text (fica ""), então caía em 'unknown'. tipo_de_mensagem
  // 'unknown' NÃO é aceito pela CHECK constraint de mensagens_do_whatsapp
  // (só aceita uma lista fixa que inclui 'button'), então o insert do
  // registro inbound falhava e era engolido silenciosamente pelo try/catch
  // best-effort de ingestInboundMessage -- a resposta nunca aparecia no chat
  // nem no Testar do canvas, mesmo o bot respondendo certo por baixo dos panos.
  if (msg.vote || msg.buttonOrListid || msg.content?.selectedDisplayText || msg.content?.selectedID) return 'button'
  return 'unknown'
}
