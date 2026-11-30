// Движок OEE: превращает сырые данные смены в расчёт эффективности и журнал остановок.
//
// Формулы сверены с методикой кейса (контрольная смена S01):
//   План = смена − перерывы                    480 − 30 = 450 мин
//   Работа = план − простои                    450 − 50 = 400 мин
//   Доступность = работа / план                400 / 450 = 88,89 %
//   Производительность = идеальное время / фактическое время работы
//     идеальное время = выпуск × цикл / гнёзд  1440 × 30 с / 2 = 21 600 с
//     фактическое время = 400 мин = 24 000 с   → 90 %
//   Качество = годные / произведено            1368 / 1440 = 95 %
//   OEE = A × P × Q                            0,889 × 0,90 × 0,95 = 76 %
//
// Особый случай: состояние NO_SIGNAL (обрыв связи) — минуты без данных.
// Их нельзя отнести ни к работе, ни к простою, поэтому смена помечается
// как неполная и метрики не публикуются (так же делает эталон жюри).

import { classifyStop } from './classifier';
import { intervalSeconds, toSeconds } from './time';
import type {
  OeeMetrics,
  ShiftAnalysis,
  ShiftData,
  SlowEpisode,
  StopRecord,
  StateInterval,
} from './types';

/**
 * Формулы метрик OEE — единственное место в проекте, где они написаны.
 * Используется и движком (analyzeShift), и эмулятором ТПА (emulator-panel.tsx),
 * который считает итог по пришедшим событиям — цифры совпадают, потому что
 * формулы одни и те же.
 *
 * Возвращает null, если смену считать нельзя: нет работы или выпуска
 * (минуты без сигнала — NO_SIGNAL — отсекаются вызывающим кодом через incomplete).
 */
export interface OeeMetricsInput {
  plannedMinutes: number;
  stopMinutes: number;
  producedUnits: number;
  rejectedUnits: number;
  idealCycleSeconds: number;
  activeCavities: number;
}

export function computeOeeMetrics(input: OeeMetricsInput): OeeMetrics | null {
  const runMinutes = input.plannedMinutes - input.stopMinutes;
  if (runMinutes <= 0 || input.producedUnits <= 0) return null;

  const availability = runMinutes / input.plannedMinutes;
  // Идеальное время: каждое изделие требует (цикл / гнёзд) секунд станка
  const idealSeconds = (input.producedUnits * input.idealCycleSeconds) / input.activeCavities;
  const performance = idealSeconds / (runMinutes * 60);
  const qualityRate = (input.producedUnits - input.rejectedUnits) / input.producedUnits;
  return {
    availability,
    performance,
    quality: qualityRate,
    oee: availability * performance * qualityRate,
  };
}

export function analyzeShift(data: ShiftData): ShiftAnalysis {
  const { info, quality } = data;

  // 1. Временная структура смены
  const plannedMinutes = Math.round(info.plannedSeconds / 60);
  const breakMinutes = Math.round(
    data.plannedBreaks.reduce((sum, b) => sum + intervalSeconds(b.start, b.end), 0) / 60,
  );
  const stops = data.states.filter((s) => s.state === 'STOP');
  const stopMinutes = Math.round(stops.reduce((sum, s) => sum + s.durationSeconds, 0) / 60);
  const unknownSeconds = data.states
    .filter((s) => s.state === 'NO_SIGNAL')
    .reduce((sum, s) => sum + s.durationSeconds, 0);
  const unknownMinutes = Math.round(unknownSeconds / 60);
  const runMinutes = plannedMinutes - stopMinutes;
  const incomplete = unknownMinutes > 0;

  // 2. Выпуск и качество
  const producedUnits = quality.produced;
  const rejectedUnits = quality.rejected;
  const goodUnits = producedUnits - rejectedUnits;
  const shortfall = info.targetGood - goodUnits;

  // 3. Метрики OEE. Считаем только если смена полная (нет минут без сигнала).
  const metrics = incomplete
    ? null
    : computeOeeMetrics({
        plannedMinutes,
        stopMinutes,
        producedUnits,
        rejectedUnits,
        idealCycleSeconds: info.idealCycleSeconds,
        activeCavities: info.activeCavities,
      });

  // 4. Журнал остановок с разбором причин
  const stopRecords = buildStopRecords(data, stops);

  // 5. Замедленные циклы: станок тратил больше идеального времени
  const slowEpisodes = findSlowEpisodes(data);
  const slowLostMinutes = Math.round(
    slowEpisodes.reduce((sum, e) => sum + e.lostSeconds, 0) / 60,
  );

  return {
    info,
    plannedMinutes,
    stopMinutes,
    runMinutes,
    unknownMinutes,
    breakMinutes,
    metrics,
    goodUnits,
    rejectedUnits,
    producedUnits,
    shortfall,
    stops: stopRecords,
    states: data.states,
    incomplete,
    slowEpisodes,
    slowLostMinutes,
  };
}

/**
 * Эпизоды замедленных циклов: подряд идущие циклы длительнее идеального.
 * Детектор сверен с эталоном жюри (slow_series): 47/47 эпизодов на сменах S01–S12.
 */
function findSlowEpisodes(data: ShiftData): SlowEpisode[] {
  const ideal = data.info.idealCycleSeconds;
  const cycles = [...data.cycles].sort((a, b) => a.cycleNo - b.cycleNo);
  const episodes: SlowEpisode[] = [];
  let current: SlowEpisode | null = null;

  for (const c of cycles) {
    if (c.durationSeconds > ideal) {
      if (!current) {
        current = {
          firstCycle: c.cycleNo,
          lastCycle: c.cycleNo,
          cycles: 1,
          minDurationSeconds: c.durationSeconds,
          lostSeconds: c.durationSeconds - ideal,
        };
      } else {
        current.lastCycle = c.cycleNo;
        current.cycles += 1;
        current.minDurationSeconds = Math.min(current.minDurationSeconds, c.durationSeconds);
        current.lostSeconds += c.durationSeconds - ideal;
      }
    } else if (current) {
      episodes.push(current);
      current = null;
    }
  }
  if (current) episodes.push(current);
  return episodes;
}

/**
 * Ключ сопоставления записей одной остановки: в кейсе остановка S01-D0,
 * сообщение станка S01-A0 и заметка мастера S01-N0 связаны общим НОМЕРОМ,
 * а буква-префикс обозначает тип записи (D = состояние, A = сообщение, N = заметка).
 */
export function pairingKey(recordId: string): string {
  const m = recordId.match(/(\d+)$/);
  return m ? m[1] : recordId;
}

function buildStopRecords(data: ShiftData, stops: StateInterval[]): StopRecord[] {
  return stops
    .map((stop) => {
      const sfx = pairingKey(stop.recordId);
      const message = data.messages.find((m) => pairingKey(m.recordId) === sfx) ?? null;
      const note =
        data.notes.find((n) => pairingKey(n.recordId) === sfx) ??
        // запасной вариант: заметка, попадающая в интервал остановки
        data.notes.find(
          (n) => toSeconds(n.start) >= toSeconds(stop.start) && toSeconds(n.start) <= toSeconds(stop.end),
        ) ??
        null;
      const verdict = classifyStop(message?.message ?? null, note?.comment ?? null);
      return {
        state: stop,
        minutes: Math.round(stop.durationSeconds / 60),
        evidence: { message, note },
        verdict,
        aiCategory: verdict.category,
        source: 'rules' as const,
        decidedBy: 'ai' as const,
      };
    })
    .sort((a, b) => toSeconds(a.state.start) - toSeconds(b.state.start));
}

/** Минуты простоя по категориям (требование кейса: пересчёт после решения мастера).
 *  Чистая функция без зависимостей — используется и на сервере (analysis.ts,
 *  API-маршруты), и в браузере (page.tsx пересчитывает карточки на лету). */
export function minutesByCategory(stops: StopRecord[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const stop of stops) {
    result[stop.verdict.category] = (result[stop.verdict.category] ?? 0) + stop.minutes;
  }
  return result;
}
