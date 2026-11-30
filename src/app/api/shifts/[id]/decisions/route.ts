// POST /api/shifts/[id]/decisions — сохранить решение мастера по остановке
//   { "stateId": "S01-D0", "category": "поломка" }
// DELETE /api/shifts/[id]/decisions?stateId=S01-D0 — вернуть вердикт системы
// DELETE /api/shifts/[id]/decisions?all=1 — сбросить все решения по смене

import { NextResponse } from 'next/server';
import { join } from 'path';
import { db } from '@/lib/db';
import { analyzeShift } from '@/lib/oee/engine';
import { loadShiftData } from '@/lib/oee/loader';
import { isValidCategory, invalidateAnalysisCache } from '@/lib/oee/analysis';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const shiftId = id.toUpperCase();
  const body = (await request.json().catch(() => null)) as
    | { stateId?: string; category?: string }
    | null;

  if (!body?.stateId || !body?.category) {
    return NextResponse.json({ error: 'Нужны поля stateId и category' }, { status: 400 });
  }
  if (!isValidCategory(body.category)) {
    return NextResponse.json({ error: `Неизвестная категория: ${body.category}` }, { status: 400 });
  }

  const data = loadShiftData(shiftId, join(process.cwd(), 'data'));
  if (!data) {
    return NextResponse.json({ error: `Смена ${shiftId} не найдена` }, { status: 404 });
  }

  // Что система предлагала до вмешательства мастера (правила — быстрые и детерминированные)
  const analysis = analyzeShift(data);
  const stop = analysis.stops.find((s) => s.state.recordId === body.stateId);
  if (!stop) {
    return NextResponse.json({ error: `Остановка ${body.stateId} не найдена` }, { status: 404 });
  }

  const saved = await db.stopDecision.upsert({
    where: { shiftId_stateId: { shiftId, stateId: body.stateId } },
    create: {
      shiftId,
      stateId: body.stateId,
      category: body.category,
      aiCategory: stop.verdict.category,
      aiSource: stop.source,
    },
    update: { category: body.category },
  });

  // Решение мастера изменило разбор — кэш смены устарел
  invalidateAnalysisCache(shiftId);

  return NextResponse.json({ decision: saved });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const shiftId = id.toUpperCase();
  const url = new URL(request.url);
  const stateId = url.searchParams.get('stateId');

  if (url.searchParams.get('all') === '1') {
    await db.stopDecision.deleteMany({ where: { shiftId } });
    invalidateAnalysisCache(shiftId);
    return NextResponse.json({ ok: true, reset: 'all' });
  }
  if (!stateId) {
    return NextResponse.json({ error: 'Укажите stateId или all=1' }, { status: 400 });
  }
  await db.stopDecision.deleteMany({ where: { shiftId, stateId } });
  invalidateAnalysisCache(shiftId);
  return NextResponse.json({ ok: true, reset: stateId });
}
