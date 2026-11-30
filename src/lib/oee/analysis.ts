// Сборка полного разбора смены: правила → локальная LLM → решения мастера из БД.
// Используется API-маршрутами; движок (engine.ts) остаётся чистым и синхронным,
// чтобы работать в автотесте без базы данных и без модели.

import { db } from '@/lib/db';
import { classifyWithLLM } from './ai';
import { analyzeShift, minutesByCategory } from './engine';
import { loadShiftData } from './loader';
import type { ShiftAnalysis, StopCategory } from './types';
import { CONFIRMED_CATEGORIES } from './types';
import { theoreticalMaxUnits } from './ui-styles';

/** Кэш готовых разборов: вкладка должна открываться мгновенно.
 *  Инвалидация: при решении мастера (POST/DELETE decisions) и по TTL —
 *  чтобы новые CSV-файлы, брошенные в data/, подхватывались без перезапуска. */
interface CacheEntry {
  analysis: ShiftAnalysis;
  builtAt: number;
}
const analysisCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 120_000;

/** Сбрасывает кэш разбора (shiftId — конкретная смена, без аргумента — вся) */
export function invalidateAnalysisCache(shiftId?: string): void {
  if (shiftId) analysisCache.delete(shiftId);
  else analysisCache.clear();
}

/** Полный разбор: классификация (правила, опционально LLM) + решения мастера.
 *  По умолчанию строится БЕЗ обращения к LLM — вкладка открывается мгновенно
 *  (серверная модель может отвечать секундами, из-за неё вкладка «висела»).
 *  Серверные вердикты LLM доступны по явному запросу ?ai=1; в интерфейсе
 *  уточнение вердиктов делает браузерная нейросеть в фоне. */
export async function buildFullAnalysis(
  shiftId: string,
  dataRoot: string,
  opts?: { withServerAi?: boolean },
): Promise<ShiftAnalysis | null> {
  const withServerAi = Boolean(opts?.withServerAi);
  const hit = analysisCache.get(shiftId);
  if (hit && hit.analysis.aiVerdictsApplied === withServerAi && Date.now() - hit.builtAt < CACHE_TTL_MS) {
    return hit.analysis;
  }

  const data = loadShiftData(shiftId, dataRoot);
  if (!data) return null;

  const analysis = analyzeShift(data);
  if (withServerAi) {
    await applyAiVerdicts(analysis);
  }
  await mergeOperatorDecisions(shiftId, analysis);
  analysis.aiVerdictsApplied = withServerAi;
  analysisCache.set(shiftId, { analysis, builtAt: Date.now() });
  return analysis;
}

/**
 * Пробует улучшить вердикты правил локальной LLM.
 * Модель недоступна — вердикты правил остаются как есть, приложение работает.
 */
export async function applyAiVerdicts(analysis: ShiftAnalysis): Promise<void> {
  for (const stop of analysis.stops) {
    const llmVerdict = await classifyWithLLM(
      stop.evidence.message?.message ?? null,
      stop.evidence.note?.comment ?? null,
    );
    if (llmVerdict) {
      stop.verdict = llmVerdict;
      stop.aiCategory = llmVerdict.category;
      stop.source = 'llm';
    }
  }
}

/** Накладывает сохранённые решения мастера: их категория становится действующей */
export async function mergeOperatorDecisions(shiftId: string, analysis: ShiftAnalysis): Promise<void> {
  const decisions = await db.stopDecision.findMany({ where: { shiftId } });
  for (const dec of decisions) {
    const stop = analysis.stops.find((s) => s.state.recordId === dec.stateId);
    if (!stop) continue;
    stop.confirmedCategory = dec.category as StopCategory;
    stop.aiCategory = dec.aiCategory as StopCategory;
    stop.source = dec.aiSource === 'llm' ? 'llm' : 'rules';
    stop.verdict = { ...stop.verdict, category: dec.category as StopCategory };
    stop.decidedBy = 'operator';
  }
}

/** Валидна ли категория (включая «на уточнение») */
export function isValidCategory(category: string): boolean {
  return category === 'на уточнение' || CONFIRMED_CATEGORIES.includes(category as never);
}

/**
 * Краткая запись смены для списков — общая для /api/shifts (селектор и прогрев)
 * и /api/summary (сводка с Парето). Один маппинг полей вместо двух: добавишь поле
 * здесь — оно появится в обоих ответах. Клиентские интерфейсы объявляют нужное
 * подмножество полей, лишние поля JSON просто игнорируют.
 */
export function toShiftRecord(a: ShiftAnalysis) {
  return {
    shiftId: a.info.shiftId,
    machineId: a.info.machineId,
    product: a.info.product,
    date: a.info.start.slice(0, 10),
    start: a.info.start,
    end: a.info.end,
    oee: a.metrics ? a.metrics.oee : null,
    availability: a.metrics ? a.metrics.availability : null,
    performance: a.metrics ? a.metrics.performance : null,
    quality: a.metrics ? a.metrics.quality : null,
    plannedMinutes: a.plannedMinutes,
    runMinutes: a.runMinutes,
    stopMinutes: a.stopMinutes,
    producedUnits: a.producedUnits,
    theoreticalUnits: theoreticalMaxUnits(a.plannedMinutes, a.info.idealCycleSeconds, a.info.activeCavities),
    unknownMinutes: a.unknownMinutes,
    slowLostMinutes: a.slowLostMinutes,
    goodUnits: a.goodUnits,
    targetGood: a.info.targetGood,
    shortfall: a.shortfall,
    rejectedUnits: a.rejectedUnits,
    categoryMinutes: minutesByCategory(a.stops),
    incomplete: a.incomplete,
  };
}
