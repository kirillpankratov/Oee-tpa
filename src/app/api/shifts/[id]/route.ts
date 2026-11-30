// GET /api/shifts/[id] — полный разбор смены: метрики OEE, лента состояний,
// остановки с вердиктом ИИ и сохранёнными решениями мастера.
//
// СКОРОСТЬ: по умолчанию разбор строится на правилах — вкладка открывается
// мгновенно. Вердикты серверной LLM (Ollama) подключаются только по ?ai=1:
// в обычном режиме уточнение делает браузерная нейросеть в фоне.

import { NextResponse } from 'next/server';
import { join } from 'path';
import { buildFullAnalysis } from '@/lib/oee/analysis';
import { minutesByCategory } from '@/lib/oee/engine';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const dataRoot = join(process.cwd(), 'data');
  const withServerAi = new URL(request.url).searchParams.get('ai') === '1';

  const analysis = await buildFullAnalysis(id.toUpperCase(), dataRoot, { withServerAi });
  if (!analysis) {
    return NextResponse.json({ error: `Смена ${id} не найдена в каталоге data/` }, { status: 404 });
  }

  return NextResponse.json({
    ...analysis,
    categoryMinutes: minutesByCategory(analysis.stops),
  });
}
