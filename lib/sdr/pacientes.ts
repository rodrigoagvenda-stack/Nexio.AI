/**
 * Quem já é paciente/cliente não é lead novo. Três formas, todas aplicam a mesma etiqueta na conversa
 * (padrão "Paciente"), e o Cockpit não cria card de lead novo pra conversa com essa etiqueta:
 *  1. contato salvo na agenda do celular conectado (GET /contacts?contactScope=address_book);
 *  2. etiqueta do WhatsApp Business (nomes configurados, ex.: "Paciente"), lida do payload do chat;
 *  3. botão no Cockpit (grava a etiqueta direto, não passa por aqui).
 * Liga por empresa em companies.features.pacientes = { contatos?: boolean, etiquetasWa?: string[], tag?: string }.
 * Tudo best-effort: falha aqui nunca derruba o recebimento da mensagem.
 */
import type { createServiceClient } from '@/lib/supabase/server'
import { getUazapiForCompany } from './uazapi-for-company'

type Sb = ReturnType<typeof createServiceClient>
export type PacientesCfg = { contatos: boolean; etiquetasWa: string[]; tag: string }

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

/** DDD + 8 ultimos digitos: casa com ou sem 55 e com ou sem o 9 extra. */
export function phoneKey(raw: string | null | undefined): string | null {
  let d = String(raw ?? '').split('@')[0].replace(/\D/g, '')
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2)
  return d.length === 10 || d.length === 11 ? d.slice(0, 2) + d.slice(-8) : null
}

export async function pacientesCfg(companyId: number, sb: Sb): Promise<PacientesCfg | null> {
  const { data } = await sb.from('companies').select('features').eq('id', companyId).maybeSingle()
  const p = ((data?.features as Record<string, unknown> | null)?.pacientes ?? null) as Partial<PacientesCfg> | null
  if (!p) return null
  const etiquetasWa = (p.etiquetasWa ?? []).map((x) => String(x).trim()).filter(Boolean)
  if (!p.contatos && !etiquetasWa.length) return null
  return { contatos: Boolean(p.contatos), etiquetasWa, tag: (p.tag ?? '').trim() || 'Paciente' }
}

/** Telefones achados num objeto da uazapi (o formato do contato varia: jid, id, phone, number...). */
function phonesIn(o: unknown): string[] {
  if (!o || typeof o !== 'object') return []
  const out: string[] = []
  for (const v of Object.values(o as Record<string, unknown>)) {
    if (typeof v === 'string' && /^\+?\d{10,15}(@s\.whatsapp\.net|@c\.us)?$/.test(v.trim())) {
      const k = phoneKey(v)
      if (k) out.push(k)
    }
  }
  return out
}
const arr = (j: unknown): unknown[] => (Array.isArray(j) ? j : j && typeof j === 'object' ? (Object.values(j as object).find(Array.isArray) as unknown[] | undefined) ?? [] : [])

const contactsCache = new Map<number, { at: number; keys: Set<string> }>()
/** Contatos salvos na agenda do celular conectado (cache de 30 min). */
export async function savedContacts(companyId: number, force = false): Promise<Set<string>> {
  const hit = contactsCache.get(companyId)
  if (!force && hit && Date.now() - hit.at < 30 * 60_000) return hit.keys
  const keys = new Set<string>()
  for (const c of arr(await (await getUazapiForCompany(companyId)).listContacts())) for (const k of phonesIn(c)) keys.add(k)
  contactsCache.set(companyId, { at: Date.now(), keys })
  return keys
}

const labelsCache = new Map<number, { at: number; ids: Set<string> }>()
/** Ids das etiquetas do WhatsApp Business com os nomes configurados (cache de 30 min). */
async function patientLabelIds(companyId: number, names: string[]): Promise<Set<string>> {
  const hit = labelsCache.get(companyId)
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.ids
  const want = new Set(names.map(plain))
  const ids = new Set<string>()
  for (const l of arr(await (await getUazapiForCompany(companyId)).listLabels())) {
    const o = l as Record<string, unknown>
    const name = String(o.name ?? o.labelName ?? o.label_name ?? '')
    const id = o.labelid ?? o.labelId ?? o.id
    if (id != null && want.has(plain(name))) ids.add(labelKey(String(id)))
  }
  labelsCache.set(companyId, { at: Date.now(), ids })
  return ids
}
/** Id da etiqueta sem o numero do aparelho: a uazapi manda o chat com "554388668233:9" e a lista de etiquetas com
 *  labelid "9". Comparar o texto inteiro nunca batia, e o filtro por etiqueta nunca marcou ninguem. */
export const labelKey = (id: string) => id.split(':').pop()!.trim()

/** Etiquetas do chat no payload do webhook (wa_label pode vir como lista ou texto separado por virgula). */
function chatLabels(chat: Record<string, unknown> | null | undefined): string[] {
  const v = chat?.wa_label ?? chat?.wa_labels ?? chat?.labels
  const list = Array.isArray(v) ? v.map(String) : typeof v === 'string' && v.trim() ? v.split(',') : []
  return list.map(labelKey).filter(Boolean)
}

/** Garante a etiqueta na conversa (e na lista de etiquetas da empresa). */
export async function addConversationTag(sb: Sb, companyId: number, conversationId: number, tag: string): Promise<boolean> {
  const { data: conv } = await sb.from('conversas_do_whatsapp').select('etiquetas').eq('id', conversationId).eq('company_id', companyId).maybeSingle()
  if (!conv) return false
  const cur = ((conv.etiquetas as string[] | null) ?? [])
  if (cur.some((t) => plain(t) === plain(tag))) return false
  await sb.from('conversas_do_whatsapp').update({ etiquetas: [...cur, tag] }).eq('id', conversationId).eq('company_id', companyId)
  const { data: has } = await sb.from('tags').select('id').eq('company_id', companyId).ilike('tag_name', tag).limit(1)
  if (!has?.length) await sb.from('tags').insert({ company_id: companyId, tag_name: tag, tag_color: '#0E9F8A', ai_can_apply: false })
  return true
}

/** Chamado a cada mensagem recebida: se o contato é paciente (agenda ou etiqueta do WhatsApp Business), etiqueta a conversa. */
export async function tagIfPatient(companyId: number, conversationId: number, phone: string, chat: Record<string, unknown> | null | undefined, sb: Sb): Promise<string | null> {
  try {
    const cfg = await pacientesCfg(companyId, sb)
    if (!cfg) return null
    let reason: string | null = null
    if (cfg.etiquetasWa.length) {
      const labels = chatLabels(chat)
      if (labels.length) {
        const ids = await patientLabelIds(companyId, cfg.etiquetasWa)
        if (labels.some((l) => ids.has(l))) reason = 'etiqueta_whatsapp'
      }
    }
    if (!reason && cfg.contatos) {
      const k = phoneKey(phone)
      if (k && (await savedContacts(companyId)).has(k)) reason = 'agenda_celular'
    }
    if (reason) await addConversationTag(sb, companyId, conversationId, cfg.tag)
    return reason
  } catch (e) {
    console.warn(`[pacientes:${companyId}]`, e instanceof Error ? e.message : e)
    return null
  }
}

/** Telefones (chave) das conversas do aparelho que têm alguma das etiquetas de paciente. */
async function labeledPhones(companyId: number, names: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  if (!names.length) return out
  labelsCache.delete(companyId)
  const ids = await patientLabelIds(companyId, names)
  if (!ids.size) return out
  const uz = await getUazapiForCompany(companyId)
  for (let offset = 0, page = 0; page < 20; page++) {
    const j = (await uz.findChats(1000, offset)) as { chats?: unknown[]; pagination?: { hasMore?: boolean; nextOffset?: number } }
    for (const c of (j.chats ?? []) as Record<string, unknown>[]) {
      if (!chatLabels(c).some((l) => ids.has(l))) continue
      const k = phoneKey(String(c.phone ?? c.wa_chatid ?? ''))
      if (k) out.add(k)
    }
    if (!j.pagination?.hasMore) break
    offset = j.pagination.nextOffset ?? offset + 1000
  }
  return out
}

/** Puxa a agenda e as etiquetas agora e marca as conversas que já existem (botão no Cockpit). */
export async function syncPatientsFromContacts(companyId: number, sb: Sb): Promise<{ contatos: number; etiquetadas: number; marcadas: number; chaves: string[] }> {
  const cfg = await pacientesCfg(companyId, sb)
  if (!cfg) return { contatos: 0, etiquetadas: 0, marcadas: 0, chaves: [] }
  const contatos = cfg.contatos ? await savedContacts(companyId, true) : new Set<string>()
  const etiquetadas = await labeledPhones(companyId, cfg.etiquetasWa).catch(() => new Set<string>())
  const { data } = await sb.from('conversas_do_whatsapp').select('id,numero_de_telefone').eq('company_id', companyId).limit(5000)
  let marcadas = 0
  for (const c of (data ?? []) as { id: number; numero_de_telefone: string }[]) {
    const k = phoneKey(c.numero_de_telefone)
    if (k && (contatos.has(k) || etiquetadas.has(k)) && (await addConversationTag(sb, companyId, c.id, cfg.tag))) marcadas++
  }
  // chaves (DDD + 8 ultimos digitos) de quem e paciente no celular: o Cockpit guarda pra reconhecer quem ainda nao conversou
  // e tirar do funil os cards que a equipe lancou a mao
  return { contatos: contatos.size, etiquetadas: etiquetadas.size, marcadas, chaves: [...new Set([...contatos, ...etiquetadas])] }
}
