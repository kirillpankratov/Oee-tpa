// Сборка таймлайна событий смены для эмулятора ТПА.
//
// Из реальных CSV-данных каталога data/ строится упорядоченный список
// событий в том порядке, в каком они возникали на станке:
//   shift_start → state (RUN/STOP/BREAK/NO_SIGNAL) → message → note
//   → cycles (выпуск партиями) → otk (сводка ОТК в конце смены) → shift_end.
// Транспорт (SSE или чанковый опрос) доставляет эти события с паузами,
// пропорциональными интервалам смены, делённым на ускорение.

import { pairingKey } from './engine';
import type { MachineMessage, OperatorNote, ShiftData } from '@/lib/oee/types';

export interface EmuEvent {
  type: 'shift_start' | 'state' | 'message' | 'note' | 'cycles' | 'otk' | 'shift_end';
  time: string; // момент смены, к которому относится событие
  [key: string]: unknown;
}

/** Собирает упорядоченный список событий смены из реальных CSV-данных */
export function buildTimeline(data: ShiftData): EmuEvent[] {
  const events: EmuEvent[] = [];

  // Сообщения и заметки привязываем к остановкам по общему номеру записи:
  // остановка S01-D0, сообщение S01-A0 и заметка S01-N0 — один и тот же номер
  const messageBySuffix = new Map<string, MachineMessage>();
  for (const m of data.messages) messageBySuffix.set(pairingKey(m.recordId), m);
  const noteBySuffix = new Map<string, OperatorNote>();
  for (const n of data.notes) noteBySuffix.set(pairingKey(n.recordId), n);

  events.push({ type: 'shift_start', time: data.info.start, info: data.info });

  for (const s of [...data.states].sort((a, b) => a.start.localeCompare(b.start))) {
    // Доказательства (сообщение станка и заметка) прикрепляем только к остановке:
    // суффиксы номеров совпадают у записей разных типов (S01-R0 и S01-D0 — оба «0»)
    const isStop = s.state === 'STOP';
    const sfx = pairingKey(s.recordId);
    events.push({
      type: 'state',
      time: s.start,
      recordId: s.recordId,
      state: s.state,
      start: s.start,
      end: s.end,
      minutes: Math.round(s.durationSeconds / 60),
      message: isStop ? messageBySuffix.get(sfx)?.message ?? null : null,
      note: isStop ? noteBySuffix.get(sfx)?.comment ?? null : null,
    });
  }
  for (const m of data.messages) {
    events.push({ type: 'message', time: m.time, recordId: m.recordId, text: m.message });
  }
  for (const n of data.notes) {
    events.push({ type: 'note', time: n.start, recordId: n.recordId, text: n.comment });
  }

  // Циклы — непрерывный выпуск. Шлём партиями по ~20 изделий (около 5 минут
  // смены): порядок возникновения сохраняется, но поток не распухает до тысяч
  const cycles = [...data.cycles].sort((a, b) => a.cycleNo - b.cycleNo);
  let bucketProduced = 0;
  let bucketCount = 0;
  let bucketLastEnd = cycles[0]?.end ?? data.info.start;
  const flushBucket = () => {
    if (bucketCount > 0) {
      events.push({
        type: 'cycles',
        time: bucketLastEnd,
        produced: bucketProduced,
        count: bucketCount,
        till: bucketLastEnd,
      });
      bucketProduced = 0;
      bucketCount = 0;
    }
  };
  for (const c of cycles) {
    bucketProduced += c.produced;
    bucketCount += 1;
    bucketLastEnd = c.end;
    if (bucketProduced >= 20) flushBucket();
  }
  flushBucket();

  events.push({
    type: 'otk',
    time: data.info.end,
    produced: data.quality.produced,
    rejected: data.quality.rejected,
  });
  events.push({ type: 'shift_end', time: data.info.end });

  return events.sort((a, b) => a.time.localeCompare(b.time));
}

export function minutesBetween(a: string, b: string): number {
  return (new Date(b).getTime() - new Date(a).getTime()) / 60_000;
}

/** Пауза перед событием: интервал смены, делённый на ускорение, с пределами */
export function eventDelayMs(prevTime: string, time: string, speed: number): number {
  const gapMinutes = Math.max(0, minutesBetween(prevTime, time));
  return Math.min(6000, Math.max(60, (gapMinutes / speed) * 60_000));
}
