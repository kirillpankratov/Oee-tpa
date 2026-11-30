// GET /api/summary — сводка по всем сменам каталога data/:
// метрики OEE, недовыпуск, простои, потери от замедленных циклов и
// минуты по категориям причин (для вкладки «Сводка» и диаграммы Парето).

import { NextResponse } from 'next/server';
import { join } from 'path';
import { listShiftIds, loadShiftData } from '@/lib/oee/loader';
import { analyzeShift } from '@/lib/oee/engine';
import { toShiftRecord } from '@/lib/oee/analysis';

export const dynamic = 'force-dynamic';

export async function GET() {
  const dataRoot = join(process.cwd(), 'data');

  const shifts = listShiftIds(dataRoot)
    .map((shiftId) => {
      const data = loadShiftData(shiftId, dataRoot);
      if (!data) return null;
      return toShiftRecord(analyzeShift(data));
    })
    .filter((s) => s !== null);

  // Агрегированный Парето потерь простоя по категориям (в минутах)
  const pareto: Record<string, number> = {};
  for (const s of shifts) {
    for (const [cat, min] of Object.entries(s.categoryMinutes)) {
      pareto[cat] = (pareto[cat] ?? 0) + (min as number);
    }
  }

  return NextResponse.json({
    shifts,
    pareto: Object.entries(pareto).sort((x, y) => y[1] - x[1]),
  });
}
