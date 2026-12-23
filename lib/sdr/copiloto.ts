/**
 * Copiloto do atendimento humano. Empresas em que a EQUIPE conversa com o lead (IA desligada pra responder),
 * mas a IA acompanha a conversa: escreve o resumo, dá a temperatura (quente, morno, frio) e diz em que etapa do
 * funil o lead está. Nunca manda mensagem.
 *
 * Roda pelo mesmo caminho do SDR: webhook salva a mensagem e abre o job (sdr_jobs) -> o worker espera o lead
 * terminar de digitar (buffer de 30s) -> processSdrMessage vê que o agente está desligado e chama runCopiloto no
 * lugar de responder. Resposta da equipe (Cockpit ou celular) também abre o job, pra ler proposta/agendamento.
 *
 * Liga por empresa: companies.features.copiloto = true.
 */
import type OpenAI from 'openai'
import type { createServiceClient } from '@/lib/supabase/server'
import { chatV3 } from './v3/extractor'
import { understandMedia } from './media-understanding'
import { checkTenantQuota, recordUsage, type UsageAcc } from '@/lib/billing/usage'

type Supabase = ReturnType<typeof createServiceClient>

const MAX_MSGS = 80
const MAX_MEDIA = 3
const NIVEL: Record<string, string> = { quente: 'Quente 🔥', morno: 'Morno 🟡', frio: 'Frio ❄️' }
export const ETAPAS = ['novo', 'qualificado', 'agendado', 'proposta', 'fechado', 'perdido'] as const
export type CopilotoEtapa = (typeof ETAPAS)[number]
export type CopilotoLeitura = {
  /** quem e o contato: so "lead" ganha temperatura e etapa */
  tipo: 'lead' | 'paciente' | 'interno' | 'engano'
  etapa: CopilotoEtapa
  quando: string | null
  valor: number | null
  motivo_perda: string | null
  proximo_passo: string | null
  /** leitura de especialista em vendas: onde travou e o que poderia ter destravado (sem culpar ninguém) */
  por_que_parou: string | null
  o_que_teria_ajudado: string | null
  at: string
}

const SCHEMA = {
  type: 'object',
  properties: {
    tipo_contato: { type: 'string', enum: ['lead', 'paciente', 'interno', 'engano'] },
    resumo: { type: 'string' },
    temperatura: { type: 'string', enum: ['quente', 'morno', 'frio', 'indefinido'] },
    motivo_temperatura: { type: 'string' },
    etapa: { type: 'string', enum: [...ETAPAS] },
    quando: { type: ['string', 'null'] },
    valor: { type: ['number', 'null'] },
    motivo_perda: { type: ['string', 'null'] },
    proximo_passo: { type: ['string', 'null'] },
    por_que_parou: { type: ['string', 'null'] },
    o_que_teria_ajudado: { type: ['string', 'null'] },
  },
  required: ['tipo_contato', 'resumo', 'temperatura', 'motivo_temperatura', 'etapa', 'quando', 'valor', 'motivo_perda', 'proximo_passo', 'por_que_parou', 'o_que_teria_ajudado'],
  additionalProperties: false,
} as const

/** A empresa usa o copiloto? (features.copiloto) */
export async function copilotoLigado(companyId: number, supabase: Supabase): Promise<boolean> {
  const { data } = await supabase.from('companies').select('features').eq('id', companyId).maybeSingle()
  return Boolean((data?.features as Record<string, unknown> | null)?.copiloto)
}

/** A conversa veio de anúncio? Meta (meta_ctwa, ctwa_clid ou id do anúncio no referral) ou Google (google_ads ou gclid). */
async function veioDeAnuncio(
  conv: { id: number; attribution_source?: string | null; ctwa_clid?: string | null; gclid?: string | null },
  supabase: Supabase,
): Promise<boolean> {
  if (conv.attribution_source === 'meta_ctwa' || conv.attribution_source === 'google_ads' || conv.ctwa_clid || conv.gclid) return true
  const { data } = await supabase.from('attribution_events').select('id').eq('conversation_id', conv.id).not('ad_id', 'is', null).limit(1)
  return Boolean(data?.length)
}

const hojeSP = () => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'full', timeStyle: 'short' }).format(new Date())
const horaSP = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))

type Row = { id: number; direcao: string | null; sender_type: string | null; nome_do_agente: string | null; texto_da_mensagem: string | null; tipo_de_mensagem: string | null; url_da_midia: string | null; metadados: unknown; carimbo_de_data_e_hora: string }

/**
 * Lê a conversa e atualiza o lead. Devolve true se rodou (a empresa usa o copiloto), false se não é com ele.
 * Nunca joga erro pra fora: o job do worker não pode quebrar por causa disso.
 */
export async function runCopiloto(companyId: number, phone: string, openai: OpenAI, supabase: Supabase): Promise<boolean> {
  try {
    if (!(await copilotoLigado(companyId, supabase))) return false
    const quota = await checkTenantQuota(companyId, supabase)
    if (!quota.allowed) {
      console.warn(`[copiloto:${companyId}] franquia estourada, leitura pulada (${phone})`)
      return true
    }

    const { data: conv } = await supabase
      .from('conversas_do_whatsapp')
      .select('id, id_do_lead, nome_do_contato, attribution_source, ctwa_clid, gclid, etiquetas')
      .eq('company_id', companyId)
      .eq('numero_de_telefone', phone)
      .maybeSingle()
    if (!conv?.id_do_lead) return true

    // Só lê quem veio de anúncio (Meta Ads ou Google Ads). Rodrigo, 22/12/2026: paciente, equipe, família e
    // fornecedor viravam "lead quente" com "atendimento falhando". Mesma regra de origem do CRM do Cockpit.
    if (!(await veioDeAnuncio(conv, supabase))) return true
    // marcado pela equipe como paciente ou equipe: a palavra da equipe vale mais que a leitura da IA
    const etiquetas = ((conv.etiquetas as string[] | null) ?? []).map((t) => t.toLowerCase())
    const { data: feat } = await supabase.from('companies').select('features').eq('id', companyId).maybeSingle()
    const tagPaciente = String(((feat?.features as { pacientes?: { tag?: string } } | null)?.pacientes?.tag) || 'Paciente').toLowerCase()
    if (etiquetas.some((t) => t === tagPaciente || t === 'paciente' || t === 'equipe')) return true

    const [{ data: lead }, { data: msgsDesc }, { data: company }] = await Promise.all([
      supabase.from('leads').select('id, resumo_ia, contact_name').eq('id', conv.id_do_lead).maybeSingle(),
      supabase
        .from('mensagens_do_whatsapp')
        .select('id, direcao, sender_type, nome_do_agente, texto_da_mensagem, tipo_de_mensagem, url_da_midia, metadados, carimbo_de_data_e_hora')
        .eq('id_da_conversacao', conv.id)
        .or('is_deleted.is.null,is_deleted.eq.false')
        .order('carimbo_de_data_e_hora', { ascending: false })
        .limit(MAX_MSGS),
      supabase.from('companies').select('name').eq('id', companyId).maybeSingle(),
    ])
    if (!lead) return true
    const rows = ((msgsDesc ?? []) as Row[]).reverse()
    if (!rows.some((r) => r.direcao === 'inbound')) return true

    // áudio e foto sem conteúdo (do lead ou da equipe): entende os mais recentes, uma vez só (fica gravado)
    const acc: UsageAcc = []
    const semConteudo = rows
      .filter((r) => ['audio', 'ptt', 'image'].includes(r.tipo_de_mensagem ?? '') && /^https?:\/\//i.test(r.url_da_midia ?? '') && !(r.metadados as { transcricao?: string } | null)?.transcricao)
      .slice(-MAX_MEDIA)
    await Promise.all(semConteudo.map(async (r) => {
      try {
        const texto = await understandMedia(r.tipo_de_mensagem as string, r.url_da_midia as string, openai)
        if (!texto) return
        const metadados = { ...((r.metadados as Record<string, unknown> | null) ?? {}), transcricao: texto, transcricao_origem: 'copiloto' }
        r.metadados = metadados
        await supabase.from('mensagens_do_whatsapp').update({ metadados }).eq('id', r.id)
      } catch (e: any) {
        console.error(`[copiloto:${companyId}] entender mídia ${r.id} falhou:`, e?.message)
      }
    }))

    const nomeLead = lead.contact_name || conv.nome_do_contato || 'Lead'
    // quem falou por ultimo e calculado aqui, nao deduzido pela IA (ela errava: dizia que a equipe devia resposta
    // quando quem sumiu foi o lead)
    const ult = rows[rows.length - 1]
    const ultLead = [...rows].reverse().find((r) => r.direcao === 'inbound')
    const dias = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86400000)
    const situacao = !ult ? '' : ult.direcao === 'inbound'
      ? `A última mensagem é do LEAD (${horaSP(ult.carimbo_de_data_e_hora)}). Quem deve a próxima mensagem é a EQUIPE.`
      : `A última mensagem é da EQUIPE (${horaSP(ult.carimbo_de_data_e_hora)}). O lead não responde desde ${ultLead ? horaSP(ultLead.carimbo_de_data_e_hora) : 'o início'}${ultLead && dias(ultLead.carimbo_de_data_e_hora) >= 1 ? ` (há ${dias(ultLead.carimbo_de_data_e_hora)} dia${dias(ultLead.carimbo_de_data_e_hora) > 1 ? 's' : ''})` : ''}. Quem deve a próxima mensagem é o LEAD.`
    const linhas = rows.map((r) => {
      const t = (r.metadados as { transcricao?: string } | null)?.transcricao
      const tipo = r.tipo_de_mensagem ?? 'text'
      const corpo = t ? `${tipo === 'image' ? '[foto] ' : '[áudio] '}${t}` : tipo === 'location' ? `[localização] ${r.texto_da_mensagem ?? ''}` : (r.texto_da_mensagem ?? '').trim() || `[${tipo}]`
      const quem = r.direcao === 'inbound' ? nomeLead : r.sender_type === 'ai' || r.sender_type === 'ia' ? 'IA' : (r.nome_do_agente || 'Equipe')
      return `[${horaSP(r.carimbo_de_data_e_hora)}] ${quem}: ${corpo}`
    })

    const completion = await chatV3(openai, {
      temperature: 0,
      max_tokens: 1500,
      response_format: { type: 'json_schema', json_schema: { name: 'copiloto', strict: true, schema: SCHEMA as any } },
      messages: [
        {
          role: 'system',
          content: `Você acompanha conversas de WhatsApp entre a equipe comercial da empresa "${company?.name ?? ''}" e um lead. Você NÃO conversa com ninguém: só lê e organiza o funil pro vendedor.
Agora é ${hojeSP()} (horário de Brasília).

Devolva:
- tipo_contato (decida ANTES de tudo, pelo conteúdo da conversa):
  "lead" = quer comprar, contratar ou agendar pela primeira vez (pergunta preço, horário, como funciona);
  "paciente" = já é cliente: pede receita, retorno, resultado de exame, remarca, paga tratamento em andamento;
  "interno" = da casa: funcionário, sócio, família, fornecedor, contador; fala de pagamentos de terceiros, links de cobrança, vendas do dia, operação;
  "engano" = número errado, spam, propaganda, vaga de emprego.
  Na dúvida entre "lead" e outro, escolha o outro: só é lead quem claramente quer comprar.
- resumo: até 100 palavras, em tópicos curtos começando com "• ", em português, só com o que importa pra venda: o que a pessoa quer; o que a equipe já fez (preço, condições, horários, dados pedidos); o que a pessoa respondeu; objeções; se parou, em que ponto parou; e quem está devendo a próxima mensagem (a equipe ou a pessoa). NUNCA escreva o que não foi dito (nada de "cidade não informada" ou "profissão não informada"). Só fatos da conversa, nada inventado.
- temperatura: julgue pelo momento ATUAL da conversa, não pelo que o lead disse lá atrás. Se a equipe falou por último e o lead parou de responder (veja SITUAÇÃO ATUAL), não é "quente": é "morno" se faz menos de 1 dia sem resposta e "frio" se já passou 1 dia ou mais. "quente" (pediu preço/proposta/horário, quer resolver logo, deu sinais claros de compra), "morno" (tem interesse real mas ainda pesquisando, sem urgência ou com objeção aberta), "frio" (só curiosidade, respostas curtas sem engajar, sumiu depois de receber informação, disse que não é agora), "indefinido" (conversa curta demais pra julgar, ex.: só um "oi").
- motivo_temperatura: uma frase com o porquê, citando o que o lead disse.
- etapa (onde o lead está HOJE no funil):
  "novo" = só chegou ou ainda não disse o que quer;
  "qualificado" = já disse o que precisa e tem perfil/interesse real;
  "agendado" = ficou combinado dia E hora de reunião, consulta, visita ou ligação;
  "proposta" = a equipe já mandou orçamento, proposta ou preço fechado pra ele decidir;
  "fechado" = o lead confirmou a compra, pagou ou fechou o contrato;
  "perdido" = o lead disse claramente que não quer, desistiu ou fechou com outro.
  Na dúvida entre duas etapas, fique com a anterior.
- quando: só se etapa = "agendado": data e hora combinadas em ISO 8601 com fuso de Brasília (ex.: 2026-11-27T14:30:00-03:00). Senão null.
- valor: só se etapa = "fechado" e o valor fechado aparece na conversa (número, em reais). Senão null.
- motivo_perda: só se etapa = "perdido": o motivo em poucas palavras. Senão null.
- proximo_passo: o que a equipe deveria fazer agora, em uma frase curta. null se não houver.
- por_que_parou: só pra "lead" que não agendou nem fechou. Leia como especialista em vendas: em que ponto exato a conversa travou e o motivo provável, pelo que está na conversa (ex.: "parou depois de receber o preço de R$ 630", "parou quando pediram CPF e data de nascimento"). Uma frase. null se agendou, fechou ou a conversa ainda está andando.
- o_que_teria_ajudado: só quando por_que_parou não é null. Uma iniciativa concreta de vendas que poderia ter destravado, sem culpar ninguém (ex.: "oferecer dois horários antes de pedir os dados", "mostrar o que está incluso antes do valor"). Uma frase, prática, que a equipe consiga fazer na próxima conversa.`,
        },
        {
          role: 'user',
          content: `RESUMO ANTERIOR:\n${lead.resumo_ia?.trim() || '(nenhum)'}\n\nCONVERSA (mais antigas primeiro):\n${linhas.join('\n')}\n\nSITUAÇÃO ATUAL (calculada pelo sistema, use exatamente isso pra dizer quem deve a próxima mensagem):\n${situacao}`,
        },
      ],
    }, 'copiloto')
    if (completion.usage) acc.push({ agent: 'copiloto', model: completion.model, promptTokens: completion.usage.prompt_tokens, completionTokens: completion.usage.completion_tokens, totalTokens: completion.usage.total_tokens })
    recordUsage(companyId, acc, supabase, quota.packageId).catch((e) => console.error('[copiloto] uso:', e?.message))

    const raw = JSON.parse(completion.choices[0]?.message?.content || '{}') as {
      tipo_contato?: string; resumo?: string; temperatura?: string; motivo_temperatura?: string; etapa?: string; quando?: string | null; valor?: number | null; motivo_perda?: string | null; proximo_passo?: string | null; por_que_parou?: string | null; o_que_teria_ajudado?: string | null
    }
    const tipo = (['lead', 'paciente', 'interno', 'engano'] as const).find((t) => t === raw.tipo_contato) ?? 'lead'
    const etapa = (ETAPAS as readonly string[]).includes(raw.etapa ?? '') ? (raw.etapa as CopilotoEtapa) : 'novo'
    const quando = etapa === 'agendado' && raw.quando && !Number.isNaN(new Date(raw.quando).getTime()) ? new Date(raw.quando).toISOString() : null
    const leitura: CopilotoLeitura = {
      tipo,
      etapa: etapa === 'agendado' && !quando ? 'qualificado' : etapa,
      quando,
      valor: etapa === 'fechado' && typeof raw.valor === 'number' && raw.valor > 0 ? raw.valor : null,
      motivo_perda: etapa === 'perdido' ? raw.motivo_perda?.trim() || null : null,
      proximo_passo: raw.proximo_passo?.trim() || null,
      por_que_parou: tipo === 'lead' ? raw.por_que_parou?.trim() || null : null,
      o_que_teria_ajudado: tipo === 'lead' ? raw.o_que_teria_ajudado?.trim() || null : null,
      at: new Date().toISOString(),
    }
    const patch: Record<string, unknown> = { copiloto: leitura, updated_at: leitura.at }
    if (raw.resumo?.trim()) patch.resumo_ia = raw.resumo.trim()
    if (tipo !== 'lead') {
      // paciente, equipe ou engano: só o resumo; sem temperatura (o Cockpit não dá nota nem cria card de lead)
      patch.nivel_interesse = null
      patch.mql_resumo = null
    } else if (raw.temperatura && NIVEL[raw.temperatura]) {
      patch.nivel_interesse = NIVEL[raw.temperatura]
      patch.mql_resumo = raw.motivo_temperatura?.trim() || null
    }
    const { error } = await supabase.from('leads').update(patch).eq('id', lead.id).eq('company_id', companyId)
    if (error) console.error(`[copiloto:${companyId}] gravar lead falhou:`, error.message)
    else console.log(`[copiloto:${companyId}] lead ${lead.id} lido: ${tipo}, ${leitura.etapa}, ${raw.temperatura}`)
    return true
  } catch (e: any) {
    console.error(`[copiloto:${companyId}] falhou (${phone}):`, e?.message)
    return true
  }
}
