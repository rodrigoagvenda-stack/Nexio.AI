import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { cockpitCompanyId } from '@/lib/cockpit-bridge'
import { syncPatientsFromContacts } from '@/lib/sdr/pacientes'

/** Ponte do Cockpit: puxa a agenda do celular conectado e etiqueta como paciente as conversas que já existem. */
export async function POST(req: NextRequest) {
  const companyId = cockpitCompanyId(req)
  if (!companyId) return NextResponse.json({ ok: false, error: 'Não autorizado' }, { status: 401 })
  try {
    return NextResponse.json({ ok: true, ...(await syncPatientsFromContacts(companyId, createServiceClient())) })
  } catch (e) {
    console.error('[cockpit/pacientes]', e)
    return NextResponse.json({ ok: false, error: 'Não consegui ler a agenda do celular agora' }, { status: 500 })
  }
}
