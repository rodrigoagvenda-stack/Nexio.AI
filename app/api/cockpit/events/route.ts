import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { cockpitCompanyId } from '@/lib/cockpit-bridge'
import { listEvents } from '@/lib/google-calendar'

/** Ponte do Cockpit: eventos da agenda da empresa cujo titulo contem `title` (so leitura; o resto da agenda nao sai daqui). */
export async function POST(req: NextRequest) {
  const companyId = cockpitCompanyId(req)
  if (!companyId) return NextResponse.json({ ok: false, error: 'Não autorizado' }, { status: 401 })
  try {
    const { start, end, title } = await req.json()
    const s = new Date(start), e = new Date(end)
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e <= s || e.getTime() - s.getTime() > 400 * 86400000) {
      return NextResponse.json({ ok: false, error: 'Período inválido' }, { status: 400 })
    }
    if (typeof title !== 'string' || title.trim().length < 5) return NextResponse.json({ ok: false, error: 'Título inválido' }, { status: 400 })
    const { data: cfg, error } = await createServiceClient().from('sdr_configs').select('google_calendar_id').eq('company_id', companyId).maybeSingle()
    if (error) throw error
    if (!cfg?.google_calendar_id) return NextResponse.json({ ok: true, connected: false, events: [] })
    return NextResponse.json({ ok: true, connected: true, events: await listEvents(companyId, cfg.google_calendar_id, s, e, title) })
  } catch (e) {
    console.error('[cockpit/events]', e)
    return NextResponse.json({ ok: false, error: 'O Google não respondeu pela conta da empresa' }, { status: 500 })
  }
}
