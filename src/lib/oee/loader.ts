// Загрузчик смен: находит в корне данных все CSV-файлы, определяет их тип
// по колонкам и собирает данные нужной смены.
//
// Такой подход не зависит от раскладки папок: и basic/S01 (свой каталог на смену),
// и advanced (все смены S02–S10 в общих файлах) обрабатываются одним кодом.
// Когда жюри принесёт свою скрытую смену, достаточно положить её CSV в каталог данных.

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { readTable } from './csv';
import { intervalSeconds, toSeconds } from './time';
import type {
  CycleRecord,
  MachineMessage,
  MachineState,
  OperatorNote,
  PlannedBreak,
  QualityRecord,
  ShiftData,
  ShiftInfo,
  StateInterval,
} from './types';

const VALID_STATES: MachineState[] = ['RUN', 'STOP', 'BREAK', 'NO_SIGNAL'];

/** Рекурсивно собирает все .csv-файлы в каталоге данных */
function collectCsvFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, name.name);
      if (name.isDirectory()) walk(full);
      else if (name.name.toLowerCase().endsWith('.csv')) out.push(full);
    }
  };
  walk(root);
  return out;
}

/**
 * Загружает данные одной смены.
 * @param shiftId идентификатор смены, например S01
 * @param dataRoot корневой каталог с CSV (по умолчанию <проект>/data)
 */
export function loadShiftData(shiftId: string, dataRoot: string): ShiftData | null {
  let info: ShiftInfo | null = null;
  const states: StateInterval[] = [];
  const plannedBreaks: PlannedBreak[] = [];
  const messages: MachineMessage[] = [];
  const notes: OperatorNote[] = [];
  const cycles: CycleRecord[] = [];
  let quality: QualityRecord | null = null;

  for (const file of collectCsvFiles(dataRoot)) {
    const rows = readTable(readFileSync(file, 'utf8'));
    const own = rows.filter((r) => r.shift_id === shiftId);
    if (own.length === 0) continue;

    const cols = own[0];
    if ('planned_seconds' in cols) {
      const r = own[0];
      info = {
        machineId: r.machine_id,
        shiftId: r.shift_id,
        product: r.product,
        start: r.start,
        end: r.end,
        plannedSeconds: Number(r.planned_seconds),
        idealCycleSeconds: Number(r.ideal_cycle_s),
        activeCavities: Number(r.active_cavities),
        targetGood: Number(r.target_good),
      };
    } else if ('state' in cols) {
      for (const r of own) {
        const state = r.state.toUpperCase() as MachineState;
        if (!VALID_STATES.includes(state)) continue;
        states.push({
          recordId: r.record_id,
          start: r.start,
          end: r.end,
          state,
          durationSeconds: intervalSeconds(r.start, r.end),
        });
      }
    } else if ('start' in cols && 'end' in cols && 'comment' in cols) {
      for (const r of own) {
        notes.push({ recordId: r.record_id, start: r.start, end: r.end, comment: r.comment });
      }
    } else if ('start' in cols && 'end' in cols) {
      for (const r of own) {
        plannedBreaks.push({ start: r.start, end: r.end });
      }
    } else if ('message' in cols) {
      for (const r of own) {
        messages.push({ recordId: r.record_id, time: r.time, message: r.message });
      }
    } else if ('rejected' in cols) {
      const r = own[0];
      const scope = r.scope === 'observed_cycles_only' ? 'observed_cycles_only' : 'whole_shift';
      quality = { scope, produced: Number(r.produced), rejected: Number(r.rejected) };
    } else if ('cycle_no' in cols) {
      for (const r of own) {
        cycles.push({
          cycleNo: Number(r.cycle_no),
          end: r.end,
          durationSeconds: Number(r.duration_s),
          produced: Number(r.produced),
        });
      }
    }
  }

  if (!info || !quality) return null;

  return {
    info,
    states: states.sort((a, b) => toSeconds(a.start) - toSeconds(b.start)),
    plannedBreaks,
    quality,
    messages,
    notes,
    cycles,
  };
}

/** Список всех смен, найденных в каталоге данных (по shifts.csv) */
export function listShiftIds(dataRoot: string): string[] {
  const ids = new Set<string>();
  for (const file of collectCsvFiles(dataRoot)) {
    const rows = readTable(readFileSync(file, 'utf8'));
    if (rows.length === 0 || !('planned_seconds' in rows[0])) continue;
    for (const r of rows) if (r.shift_id) ids.add(r.shift_id);
  }
  return [...ids].sort();
}
