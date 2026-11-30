// GET /api/emulator-chunk?shift=S01&speed=N&startedAt=<ms>&cursor=<k>
//
// Эмулятор ТПА: выдаёт порцию событий смены, которые «уже произошли»
// к текущему моменту реального времени. Транспорт — обычный JSON-запрос
// (без длинных потоков), поэтому эмулятор одинаково работает через любой
// прокси, в локальной сети и на бессерверных платформах.
//
// Как это работает:
//   1. Клиент при запуске смены делает первый вызов без startedAt —
//      сервер возвращает серверное время startedAt (точка отсчёта смены).
//   2. Далее клиент опрашивает раз в полсекунды, передавая startedAt и
//      cursor (сколько событий уже получил).
//   3. Сервер вычисляет суммарные паузы событий (интервал смены / speed,
//      с пределами 60 мс…6 с) и возвращает те, чей срок уже наступил.
//   4. Когда все события выданы — done: true.
//
// Данные реальные — из каталога data/.

import { join } from 'path';
import { loadShiftData } from '@/lib/oee/loader';
import { buildTimeline, eventDelayMs, type EmuEvent } from '@/lib/oee/emulator-timeline';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const shiftId = (url.searchParams.get('shift') ?? 'S01').toUpperCase();
  const speed = Math.min(600, Math.max(20, Number(url.searchParams.get('speed')) || 150));
  const startedAt = Number(url.searchParams.get('startedAt')) || Date.now();
  const cursor = Math.max(0, Math.trunc(Number(url.searchParams.get('cursor')) || 0));

  const data = loadShiftData(shiftId, join(process.cwd(), 'data'));
  if (!data) {
    return Response.json({ error: `Смена ${shiftId} не найдена в каталоге data/` }, { status: 404 });
  }

  const timeline = buildTimeline(data);

  // Суммарная пауза от начала смены до каждого события (считается один раз)
  let acc = 0;
  let prev = timeline[0]?.time ?? data.info.start;
  const cumulative: number[] = timeline.map((ev: EmuEvent) => {
    acc += eventDelayMs(prev, ev.time, speed);
    prev = ev.time;
    return acc;
  });

  const elapsed = Date.now() - startedAt;
  const events: EmuEvent[] = [];
  let nextCursor = cursor;
  while (nextCursor < timeline.length && cumulative[nextCursor] <= elapsed) {
    events.push(timeline[nextCursor]);
    nextCursor += 1;
  }

  const done = nextCursor >= timeline.length;
  return Response.json(
    { startedAt, cursor: nextCursor, done, totalEvents: timeline.length, shiftId, speed, events },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
