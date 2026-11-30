/**
 * Автотест движка OEE.
 *
 * Работает в двух режимах:
 *   Режим А (по умолчанию, самодостаточный): смены S01–S10 из публичных
 *   данных каталога data/ проверяются против контрольных цифр из условия
 *   кейса (смена S01) и инвариантов методики — без внешних файлов.
 *   Режим Б (если есть эталон жюри reference/jury/*.csv — каталог не
 *   публикуется): полное сравнение метрик всех смен (включая скрытые
 *   S11–S12 из reference/jury/unseen), классификатора и детектора
 *   замедленных циклов с файлами эталона.
 *
 * Запуск: npm run validate
 */

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { readTable } from '../src/lib/oee/csv';
import { loadShiftData, listShiftIds } from '../src/lib/oee/loader';
import { analyzeShift } from '../src/lib/oee/engine';
import { generateSyntheticShift } from '../src/lib/oee/shift-generator';
import { toSeconds } from '../src/lib/oee/time';
import { CONFIRMED_CATEGORIES, type StopCategory } from '../src/lib/oee/types';
import type { ShiftAnalysis } from '../src/lib/oee/types';

const ROOT = join(__dirname, '..');
const DATA_ROOT = join(ROOT, 'data');
const JURY_ROOT = join(ROOT, 'reference', 'jury');
const UNSEEN_ROOT = join(JURY_ROOT, 'unseen');
const TOLERANCE = 0.01; // п.п.

let passed = 0;
let failed = 0;
let total = 0;

function check(label: string, ok: boolean, detail: string) {
  total++;
  if (ok) {
    passed++;
    console.log(`  ✓ ${label} ${detail}`);
  } else {
    failed++;
    console.log(`  ✗ ${label} ${detail}`);
  }
}

function pct(x: number | null | undefined): string {
  return x == null ? '—' : `${(x * 100).toFixed(4)}%`;
}

/** Разница в процентных пунктах между расчётом и ожиданием */
function ppDiff(actual: number, expectedPct: number): number {
  return Math.abs(actual * 100 - expectedPct);
}

const hasJuryReference = existsSync(join(JURY_ROOT, 'shift_answers.csv'));

if (hasJuryReference) {
  runJuryReferenceMode();
} else {
  runSelfCheckMode();
}

/* ================================================================
   Режим А: самопроверка против условия кейса (без внешних файлов)
   ================================================================ */

function runSelfCheckMode() {
  console.log('\n=== 1. Смена S01 против контрольных цифр из условия кейса ===\n');
  checkS01AgainstCase();

  console.log('\n=== 2. Классификатор: остановки S01 (причины видны в данных смены) ===\n');
  checkS01Stops();

  console.log('\n=== 3. Инварианты методики по всем сменам S01–S10 ===\n');
  checkInvariants();

  checkGenerator();

  console.log('\n=== Итоги ===\n');
  console.log(`Пройдено проверок: ${passed}/${total}`);
  console.log(
    `\nИТОГ: ${failed === 0 ? 'ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ — движок соответствует условию кейса' : `ПРОВАЛЕНО ПРОВЕРОК: ${failed}`}`,
  );
  process.exit(failed === 0 ? 0 : 1);
}

function checkS01AgainstCase() {
  const data = loadShiftData('S01', DATA_ROOT);
  if (!data) {
    check('S01 загружена', false, 'данные не найдены');
    return;
  }
  const a = analyzeShift(data);

  // Контрольные значения из условия кейса
  check('плановое время', a.plannedMinutes === 450, `расчёт ${a.plannedMinutes} мин, кейс 450 мин`);
  check('простой', a.stopMinutes === 50, `расчёт ${a.stopMinutes} мин, кейс 50 мин`);
  check('перерыв', a.breakMinutes === 30, `расчёт ${a.breakMinutes} мин, кейс 30 мин`);
  check('время работы', a.runMinutes === 400, `расчёт ${a.runMinutes} мин, кейс 400 мин`);
  check('смена полная', !a.incomplete && a.metrics !== null, 'NO_SIGNAL нет, метрики опубликованы');

  check(
    'доступность',
    a.metrics !== null && ppDiff(a.metrics.availability, 88.89) <= TOLERANCE,
    `расчёт ${pct(a.metrics?.availability)}, кейс 88,89 %`,
  );
  check(
    'производительность',
    a.metrics !== null && ppDiff(a.metrics.performance, 90.0) <= TOLERANCE,
    `расчёт ${pct(a.metrics?.performance)}, кейс 90,00 %`,
  );
  check(
    'качество',
    a.metrics !== null && ppDiff(a.metrics.quality, 95.0) <= TOLERANCE,
    `расчёт ${pct(a.metrics?.quality)}, кейс 95,00 %`,
  );
  check(
    'OEE',
    a.metrics !== null && ppDiff(a.metrics.oee, 76.0) <= TOLERANCE,
    `расчёт ${pct(a.metrics?.oee)}, кейс 76,00 %`,
  );

  check('сменное задание', a.info.targetGood === 1500, `расчёт ${a.info.targetGood} шт, кейс 1500 шт`);
  check('произведено', a.producedUnits === 1440, `расчёт ${a.producedUnits} шт, кейс 1440 шт`);
  check('брак', a.rejectedUnits === 72, `расчёт ${a.rejectedUnits} шт, кейс 72 шт`);
  check('годных принято', a.goodUnits === 1368, `расчёт ${a.goodUnits} шт, кейс 1368 шт`);
  check('недовыпуск', a.shortfall === 132, `расчёт ${a.shortfall} шт, кейс 132 шт`);
  check(
    'замедленные циклы',
    a.slowEpisodes.length > 0 && Math.round(a.slowLostMinutes) === 40,
    `потери ${Math.round(a.slowLostMinutes)} мин, кейс 40 мин`,
  );
}

function checkS01Stops() {
  const data = loadShiftData('S01', DATA_ROOT);
  if (!data) {
    check('S01 загружена', false, 'данные не найдены');
    return;
  }
  const a = analyzeShift(data);

  const expectations: Array<{ id: string; expected: StopCategory; why: string }> = [
    {
      id: 'S01-D0',
      expected: 'поломка',
      why: '«падение давления в контуре» + «устранили течь» — согласуются',
    },
    {
      id: 'S01-D2',
      expected: 'ожидание сырья',
      why: '«нижний уровень в бункере» + «гранулу подвезли» — согласуются',
    },
  ];

  for (const e of expectations) {
    const stop = a.stops.find((s) => s.state.recordId === e.id);
    if (!stop) {
      check(`${e.id} → «${e.expected}»`, false, 'остановка не найдена');
      continue;
    }
    check(
      `${e.id} → «${e.expected}»`,
      stop.verdict.category === e.expected && stop.verdict.confidence === 'high',
      `система: «${stop.verdict.category}» (${stop.minutes} мин), уверенность ${stop.verdict.confidence} — ${e.why}`,
    );
    check(`${e.id}: объяснение приложено`, stop.verdict.explanation.length > 0, `«${stop.verdict.explanation}»`);
  }
}

function checkInvariants() {
  const ids = listShiftIds(DATA_ROOT);
  check('список смен', ids.length === 10, `найдено смен: ${ids.length} (${ids.join(', ')})`);

  let stopCount = 0;
  let categorized = 0;

  for (const id of ids) {
    const data = loadShiftData(id, DATA_ROOT);
    if (!data) {
      check(`${id}: данные`, false, 'не найдены');
      continue;
    }
    const a = analyzeShift(data);

    // Числовые инварианты
    check(
      `${id}: годные = произведено − брак`,
      a.goodUnits === a.producedUnits - a.rejectedUnits,
      `${a.producedUnits} − ${a.rejectedUnits} = ${a.goodUnits} шт`,
    );
    check(
      `${id}: недовыпуск = задание − годные`,
      a.shortfall === a.info.targetGood - a.goodUnits,
      `задание ${a.info.targetGood}, годные ${a.goodUnits}, недовыпуск ${a.shortfall} шт`,
    );
    const cyclesSum = data.cycles.reduce((s, c) => s + c.produced, 0);
    check(
      `${id}: выпуск по циклам = сводке ОТК`,
      cyclesSum === a.producedUnits,
      `циклы ${cyclesSum} шт, ОТК ${a.producedUnits} шт`,
    );

    if (a.incomplete) {
      // Смена с обрывом связи: честно скрываем метрики
      check(`${id}: NO_SIGNAL`, a.unknownMinutes > 0 && a.metrics === null, `${a.unknownMinutes} мин без сигнала, метрики скрыты`);
    } else {
      // Формулы методики: A, P, Q и OEE = A × P × Q
      const m = a.metrics!;
      check(
        `${id}: доступность = работа / план`,
        Math.abs(m.availability - a.runMinutes / a.plannedMinutes) < 1e-9,
        `${pct(m.availability)} = ${a.runMinutes}/${a.plannedMinutes} мин`,
      );
      const idealSeconds = (a.producedUnits * a.info.idealCycleSeconds) / a.info.activeCavities;
      check(
        `${id}: производительность = идеал / факт`,
        Math.abs(m.performance - idealSeconds / (a.runMinutes * 60)) < 1e-9,
        `${pct(m.performance)}`,
      );
      check(
        `${id}: качество = годные / произведено`,
        Math.abs(m.quality - a.goodUnits / a.producedUnits) < 1e-9,
        `${pct(m.quality)} = ${a.goodUnits}/${a.producedUnits}`,
      );
      check(
        `${id}: OEE = A × P × Q`,
        Math.abs(m.oee - m.availability * m.performance * m.quality) < 1e-12,
        `${pct(m.oee)}`,
      );
    }

    // Классификатор: каждая остановка получает допустимую категорию и объяснение
    for (const stop of a.stops) {
      stopCount++;
      const allowed = [...CONFIRMED_CATEGORIES, 'на уточнение'] as StopCategory[];
      const okCategory = allowed.includes(stop.verdict.category);
      const okExplained = stop.verdict.explanation.length > 0;
      if (okCategory && okExplained) categorized++;
      check(
        `${id}/${stop.state.recordId}: вердикт корректен`,
        okCategory && okExplained,
        `«${stop.verdict.category}» (${stop.verdict.confidence}), ${stop.minutes} мин`,
      );
    }

    // Замедленные циклы: эпизод — это циклы длиннее идеального
    for (const ep of a.slowEpisodes) {
      check(
        `${id}: эпизод циклов ${ep.firstCycle}–${ep.lastCycle}`,
        ep.minDurationSeconds > a.info.idealCycleSeconds && ep.lostSeconds > 0,
        `минимальный цикл ${ep.minDurationSeconds} с > идеала ${a.info.idealCycleSeconds} с, потери ${Math.round(ep.lostSeconds / 60)} мин`,
      );
    }
  }

  check(
    'классификатор: все остановки классифицированы',
    categorized === stopCount,
    `${categorized}/${stopCount} остановок получили допустимую категорию с объяснением`,
  );
}

/* ================================================================
   Раздел 4 (общий для обоих режимов): генератор синтетических смен.
   Проверяем то, на чём держится демонстрация «Симуляция смены»:
   детерминированность (один seed — одна смена), корректность структуры
   данных и главное — классификатор называет именно те категории,
   которые генератор заложил в смену (движок и классификатор работают
   на данных, которых не было при разработке).
   ================================================================ */

function checkGenerator() {
  console.log('\n=== 4. Генератор синтетических смен (детерминированность и сценарий) ===\n');
  const seeds = [7, 42, 2026, 777, 91345];

  for (const seed of seeds) {
    const g = generateSyntheticShift(seed);
    const a = analyzeShift(g.data);
    console.log(`Смена ${g.data.info.shiftId} (seed ${seed}): остановок ${a.stops.length}, простой ${a.stopMinutes} мин`);

    // Смена собрана и полная: метрики публикуются
    check(
      `${seed}: смена полная, метрики опубликованы`,
      !a.incomplete && a.metrics !== null,
      `OEE ${pct(a.metrics?.oee)}`,
    );

    // Лента состояний: отсортирована, без пересечений, внутри границ смены
    let okTimeline = true;
    for (let i = 0; i < g.data.states.length; i++) {
      const s = g.data.states[i];
      if (toSeconds(s.start) < toSeconds(g.data.info.start) || toSeconds(s.end) > toSeconds(g.data.info.end)) okTimeline = false;
      if (i > 0 && toSeconds(s.start) < toSeconds(g.data.states[i - 1].end)) okTimeline = false;
    }
    check(
      `${seed}: лента состояний без пересечений`,
      okTimeline,
      `${g.data.states.length} интервалов (${g.data.states.filter((s) => s.state === 'STOP').length} STOP, ${g.data.states.filter((s) => s.state === 'BREAK').length} BREAK)`,
    );

    // У каждой остановки есть оба доказательства: сообщение станка и заметка
    check(
      `${seed}: у остановок есть сообщения и заметки`,
      a.stops.every((s) => s.evidence.message !== null && s.evidence.note !== null),
      `${a.stops.length} остановок`,
    );

    // Выпуск по циклам сходится со сводкой ОТК
    const cyclesSum = g.data.cycles.reduce((s, c) => s + c.produced, 0);
    check(
      `${seed}: выпуск по циклам = сводке ОТК`,
      cyclesSum === a.producedUnits,
      `циклы ${cyclesSum} шт, ОТК ${a.producedUnits} шт`,
    );

    // Метрики в разумных пределах: больше нуля и не выше 100 %
    const m = a.metrics!;
    check(
      `${seed}: метрики в пределах (0…100 %]`,
      m.availability > 0 && m.availability <= 1 && m.performance > 0 && m.performance <= 1 && m.quality > 0 && m.quality <= 1,
      `A ${pct(m.availability)}, P ${pct(m.performance)}, Q ${pct(m.quality)}`,
    );

    // Главное: классификатор называет те категории, что заложил генератор
    const mismatches = g.intended.filter((i) => {
      const stop = a.stops.find((s) => s.state.recordId === i.stateId);
      return !stop || stop.verdict.category !== i.category;
    });
    check(
      `${seed}: вердикты совпали со сценарием`,
      mismatches.length === 0,
      mismatches.length === 0
        ? `${g.intended.length}/${g.intended.length} остановок — ${g.scenario}`
        : `расхождения: ${mismatches.map((i) => i.stateId).join(', ')}`,
    );

    // Детерминированность: тот же seed — те же данные байт в байт
    const again = JSON.stringify(generateSyntheticShift(seed).data);
    check(
      `${seed}: повторный запуск даёт ту же смену`,
      again === JSON.stringify(g.data),
      `seed ${seed} воспроизводим`,
    );
  }

  // Разные seed — разные смены (не одна и та же под разными номерами)
  const ids = new Set(seeds.map((s) => generateSyntheticShift(s).data.info.shiftId));
  const statesCounts = new Set(seeds.map((s) => generateSyntheticShift(s).data.states.length));
  check(
    'разные seed дают разные смены',
    ids.size === seeds.length && statesCounts.size > 1,
    `${ids.size} разных номеров смен`,
  );
}

/* ================================================================
   Режим Б: полное сравнение с эталоном жюри (если каталог на месте).
   Эталон не публикуется — режим включается автоматически при наличии
   reference/jury/shift_answers.csv.
   ================================================================ */

function runJuryReferenceMode() {
  console.log('Найден эталон жюри (reference/jury) — режим полного сравнения.\n');
  juryShiftMetrics();
  juryStops();
  jurySlowSeries();

  checkGenerator();

  console.log('\n=== Итоги ===\n');
  console.log(`Пройдено проверок: ${passed}/${total}`);
  console.log(`\nИТОГ: ${failed === 0 ? 'ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ — движок совпадает с эталоном жюри' : `ПРОВАЛЕНО ПРОВЕРОК: ${failed}`}`);
  process.exit(failed === 0 ? 0 : 1);
}

function juryShiftMetrics() {
  console.log('=== 1. Метрики смен против эталона жюри (shift_answers.csv) ===\n');
  const shiftAnswers = readTable(readFileSync(join(JURY_ROOT, 'shift_answers.csv'), 'utf8'));

  for (const answer of shiftAnswers) {
    const id = answer.shift_id;
    const dataRoot = id === 'S11' || id === 'S12' ? UNSEEN_ROOT : DATA_ROOT;
    const data = loadShiftData(id, dataRoot);
    if (!data) {
      check(`${id}: данные`, false, 'не найдены');
      continue;
    }
    const a = analyzeShift(data);

    console.log(`Смена ${id} (станок ${a.info.machineId}, изделие «${a.info.product}»):`);

    check('плановое время', a.plannedMinutes === Number(answer.planned_min), `расчёт ${a.plannedMinutes} мин, эталон ${answer.planned_min} мин`);
    check('простой', a.stopMinutes === Number(answer.confirmed_stop_min), `расчёт ${a.stopMinutes} мин, эталон ${answer.confirmed_stop_min} мин`);

    const expectedUnknown = Number(answer.unknown_min || 0);
    check('минуты без сигнала', a.unknownMinutes === expectedUnknown, `расчёт ${a.unknownMinutes} мин, эталон ${expectedUnknown} мин`);

    if (answer.OEE_pct === '') {
      // Эталон намеренно не публикует метрики смены с обрывом связи
      check('неполная смена помечена', a.incomplete && a.metrics === null, 'метрики скрыты, как в эталоне');
      console.log('');
      continue;
    }

    check('доступность', ppDiff(a.metrics!.availability, Number(answer.A_pct)) <= TOLERANCE, `расчёт ${pct(a.metrics!.availability)}, эталон ${answer.A_pct}%`);
    check('производительность', ppDiff(a.metrics!.performance, Number(answer.P_pct)) <= TOLERANCE, `расчёт ${pct(a.metrics!.performance)}, эталон ${answer.P_pct}%`);
    check('качество', ppDiff(a.metrics!.quality, Number(answer.Q_pct)) <= TOLERANCE, `расчёт ${pct(a.metrics!.quality)}, эталон ${answer.Q_pct}%`);
    check('OEE', ppDiff(a.metrics!.oee, Number(answer.OEE_pct)) <= TOLERANCE, `расчёт ${pct(a.metrics!.oee)}, эталон ${answer.OEE_pct}%`);

    check(
      'недовыпуск',
      Number(answer.observed_units) - Number(answer.observed_rejects) === a.goodUnits && a.info.targetGood - a.goodUnits === a.shortfall,
      `годных ${a.goodUnits}, недовыпуск ${a.shortfall} шт (задание ${a.info.targetGood} шт)`,
    );
    console.log('');
  }
}

function juryStops() {
  console.log('=== 2. Классификатор причин остановок против эталона жюри (stop_answers.csv) ===\n');
  const stopAnswers = readTable(readFileSync(join(JURY_ROOT, 'stop_answers.csv'), 'utf8'));
  const byCategory: Record<string, { ok: number; total: number }> = {};

  for (const answer of stopAnswers) {
    const id = answer.shift_id;
    const dataRoot = id === 'S11' || id === 'S12' ? UNSEEN_ROOT : DATA_ROOT;
    const data = loadShiftData(id, dataRoot);
    if (!data) {
      check(`${id}: данные`, false, 'не найдены');
      continue;
    }
    const a: ShiftAnalysis = analyzeShift(data);
    const stop = a.stops.find((s) => s.state.recordId === answer.state_id);
    if (!stop) {
      check(`${answer.state_id}`, false, 'остановка не найдена');
      continue;
    }
    const expected = answer.expected as StopCategory;
    const ok = stop.verdict.category === expected;
    byCategory[expected] ??= { ok: 0, total: 0 };
    byCategory[expected].total++;
    if (ok) byCategory[expected].ok++;
    check(
      `${answer.state_id} → «${expected}»`,
      ok,
      `система: «${stop.verdict.category}» (${stop.minutes} мин), уверенность: ${stop.verdict.confidence}`,
    );
  }

  for (const [cat, v] of Object.entries(byCategory)) {
    console.log(`   «${cat}»: ${v.ok}/${v.total}`);
  }
  console.log('');
}

function jurySlowSeries() {
  console.log('=== 3. Детектор замедленных циклов против эталона жюри (slow_series.csv) ===\n');
  const slowSeries = readTable(readFileSync(join(JURY_ROOT, 'slow_series.csv'), 'utf8'));

  for (const expected of slowSeries) {
    const id = expected.shift_id;
    const dataRoot = id === 'S11' || id === 'S12' ? UNSEEN_ROOT : DATA_ROOT;
    const data = loadShiftData(id, dataRoot);
    if (!data) {
      check(`${id}: данные`, false, 'не найдены');
      continue;
    }
    const a = analyzeShift(data);
    const episode = a.slowEpisodes.find(
      (e) => String(e.firstCycle) === expected.first_cycle && String(e.lastCycle) === expected.last_cycle,
    );
    const ok = !!episode && String(episode!.minDurationSeconds) === expected.minimum_cycle_s;
    check(
      `${expected.shift_id} циклы ${expected.first_cycle}–${expected.last_cycle}`,
      ok,
      ok
        ? `эпизод найден, минимальный цикл ${episode!.minDurationSeconds} с — совпадает`
        : `эталон: ${expected.first_cycle}–${expected.last_cycle} мин ${expected.minimum_cycle_s} с, у системы: ${
            a.slowEpisodes.map((e) => `${e.firstCycle}–${e.lastCycle} мин ${e.minDurationSeconds} с`).join('; ') || 'нет эпизодов'
          }`,
    );
  }
}
