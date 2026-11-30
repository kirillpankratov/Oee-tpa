// Общие визуальные константы и форматирование для всех экранов (разбор, сводка,
// эмулятор). Клиентский модуль: без серверных зависимостей.

import type { StopCategory } from '@/lib/oee/types';

export const CATEGORY_STYLES: Record<string, string> = {
  'поломка': 'bg-red-500/15 text-red-300 border-red-500/40',
  'переналадка': 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  'ожидание сырья': 'bg-orange-500/15 text-orange-300 border-orange-500/40',
  'иное': 'bg-zinc-500/15 text-zinc-300 border-zinc-500/40',
  'на уточнение': 'bg-violet-500/15 text-violet-300 border-violet-500/40',
};

export const CATEGORY_BAR: Record<string, string> = {
  'поломка': 'bg-red-500',
  'переналадка': 'bg-amber-500',
  'ожидание сырья': 'bg-orange-500',
  'иное': 'bg-zinc-500',
  'на уточнение': 'bg-violet-500',
};

export const CATEGORIES: StopCategory[] = ['поломка', 'переналадка', 'ожидание сырья', 'иное', 'на уточнение'];

/** Цвет сегмента ленты состояний станка (разбор смены и эмулятор) */
export const STATE_BAR: Record<string, string> = {
  RUN: 'bg-emerald-500',
  STOP: 'bg-red-500',
  BREAK: 'bg-zinc-400',
  NO_SIGNAL: 'bg-amber-400',
};

/** Подпись состояния станка на ленте и в легенде */
export const STATE_LABEL: Record<string, string> = {
  RUN: 'Работа',
  STOP: 'Простой',
  BREAK: 'Перерыв',
  NO_SIGNAL: 'Нет сигнала',
};

/** ISO-строка «…T09:23:00+05:00» → «09:23» — по строке, без таймзоны сервера:
 *  у станка своё локальное время, и часовой пояс машины жюри не должен его сдвигать */
export function fmtTime(iso: string): string {
  const m = iso.match(/T(\d{2}):(\d{2})/);
  return m ? `${m[1]}:${m[2]}` : iso;
}

export function fmtPct(x: number, digits = 2): string {
  return `${(x * 100).toFixed(digits).replace('.', ',')} %`;
}

/** Теоретический максимум выпуска: вся смена — идеальные циклы */
export function theoreticalMaxUnits(plannedMinutes: number, idealCycleSeconds: number, activeCavities: number): number {
  return Math.floor((plannedMinutes * 60 * activeCavities) / idealCycleSeconds);
}
