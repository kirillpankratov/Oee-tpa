// GET /api/shifts — список смен (для селектора и прогрева кэша).
// Маппинг полей общий с /api/summary — см. toShiftRecord в analysis.ts.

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

  return NextResponse.json({ shifts });
}
