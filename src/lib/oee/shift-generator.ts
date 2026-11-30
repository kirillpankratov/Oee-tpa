// Генератор синтетических (выдуманных) смен.
//
// Зачем: показать, что весь конвейер разбора — движок OEE, классификатор
// причин, детектор замедленных циклов — работает на данных, которых не было
// при разработке. Генератор создаёт сырые записи ровно в том формате, в каком
// их отдаёт заводская выгрузка (7 CSV-таблиц кейса: shifts, states,
// planned_breaks, messages, notes, cycles, quality), а разбор делает тот же
// код, что и для реальных смен (engine.ts + classifier.ts).
//
// Принцип честности: генератор ничего не «знает» про вердикты. Он только
// закладывает сценарий (пара «сообщение станка + заметка мастера» из тех же
// слов-маркеров, что в настоящих записях) и запоминает, что хотел получить.
// Категорию называет классификатор, а автотест (npm run validate, раздел
// «Генератор синтетических смен») сверяет одно с другим.
//
// Детерминированность: один и тот же seed всегда даёт одну и ту же смену —
// демонстрацию можно повторить перед жюри или на другом компьютере.
//
// Границы модуля: чистые функции, без обращения к БД, файлам и сети —
// работает и на сервере, и в браузере.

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
  StopCategory,
} from './types';

/** Смена, созданная генератором */
export interface GeneratedShift {
  seed: number;
  /** Сырые данные в формате заводской CSV-выгрузки */
  data: ShiftData;
  /** Сценарий, заложенный генератором: ожидаемая категория каждой остановки */
  intended: Array<{ stateId: string; category: StopCategory }>;
  /** Человекочитаемый сценарий для подписи в интерфейсе, например «поломка · переналадка» */
  scenario: string;
}

/**
 * Детерминированный ГПСЧ (mulberry32): для одного seed всегда одна
 * последовательность «случайных» чисел — смена воспроизводима.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Шаблоны остановок: пара «сообщение станка + заметка мастера» и категория,
 * которую генератор считает правильной. Формулировки собраны из тех же
 * слов-маркеров, по которым классификатор (classifier.ts) читает настоящие
 * записи завода: «давление», «бункер», «наладка», «тару» и т. д.
 * В том числе шаблоны с противоречивыми источниками и без информации —
 * на них классификатор должен честно отвечать «на уточнение».
 */
interface StopTemplate {
  message: string;
  note: string;
  intended: StopCategory;
}

const STOP_TEMPLATES: StopTemplate[] = [
  // Поломка: станок сообщает об аварии, мастер — об устранении
  {
    message: 'Падение давления в гидроконтуре',
    note: 'Устранили течь, заменили уплотнение.',
    intended: 'поломка',
  },
  {
    message: 'Аварийный останов: сработала защита гидронасоса',
    note: 'Вызывали механика, заменили деталь.',
    intended: 'поломка',
  },
  // Переналадка: смена формы/оснастки
  {
    message: 'Выбран режим настройки',
    note: 'Поставили другую форму, проверили первый отлив.',
    intended: 'переналадка',
  },
  {
    message: 'Ручная наладка пресс-формы',
    note: 'Переналадка на новое изделие, пробная деталь.',
    intended: 'переналадка',
  },
  // Ожидание сырья: бункер опустел, материал подвезли
  {
    message: 'Нижний уровень в бункере',
    note: 'Гранулу подвезли только к концу остановки.',
    intended: 'ожидание сырья',
  },
  {
    message: 'Отсутствие гранулята в бункере',
    note: 'Ждали материал со склада, привезли биг-бэг.',
    intended: 'ожидание сырья',
  },
  // Иное: организационные причины без признаков аварии
  {
    message: 'Цикл остановлен с панели',
    note: 'Пересчитывали тару по просьбе ОТК.',
    intended: 'иное',
  },
  {
    message: 'Остановка с панели оператором',
    note: 'Инструктаж смены прямо на линии.',
    intended: 'иное',
  },
  // На уточнение: в журнале нет информации о причине
  {
    message: 'Цикл остановлен с панели',
    note: 'Подробностей в журнале нет.',
    intended: 'на уточнение',
  },
  // На уточнение: источники противоречат друг другу
  {
    message: 'Нижний уровень в бункере',
    note: 'Поставили другую форму, проверили первый отлив.',
    intended: 'на уточнение',
  },
];

/**
 * «Парк» станков и изделий для синтетических смен. Изделия вымышленные
 * (в кейсе — Корпус и Крышка), чтобы синтетическую смену нельзя было
 * спутать с реальными сменами кейса.
 */
const MACHINES = [
  { machineId: 'TPA-01', product: 'Контейнер', cavities: 2, cycleSeconds: 30 },
  { machineId: 'TPA-02', product: 'Пробка', cavities: 4, cycleSeconds: 24 },
  { machineId: 'TPA-03', product: 'Хомут', cavities: 4, cycleSeconds: 36 },
];

// Календарь смены: фиксированная дата и таймзона, как в данных завода.
// Дата не зависит от «сегодня» — смена воспроизводима в любой день.
const SHIFT_DATE = '2026-11-28';
const TZ = '+05:00';
const DAY_START_SECONDS = 8 * 3600; // смена начинается в 08:00
const SHIFT_SECONDS = 8 * 3600; // длительность смены 8 часов (до 16:00)
const LUNCH_SECONDS = 30 * 60; // обед 30 минут — как в кейсе

/** Секунды от начала смены → ISO-строка в формате данных завода */
function iso(secondsFromShiftStart: number): string {
  const total = DAY_START_SECONDS + Math.round(secondsFromShiftStart);
  const hh = String(Math.floor(total / 3600) % 24).padStart(2, '0');
  const mm = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${SHIFT_DATE}T${hh}:${mm}:${ss}${TZ}`;
}

/**
 * Создаёт выдуманную смену по числу seed. Один seed — одна и та же смена.
 * Смена всегда «полная» (без NO_SIGNAL), чтобы метрики OEE публиковались.
 */
export function generateSyntheticShift(seed: number): GeneratedShift {
  const rng = mulberry32(seed);
  const pick = <T>(arr: T[]): T => arr[Math.floor(rng() * arr.length)];
  const between = (min: number, max: number) => min + rng() * (max - min);
  const intBetween = (min: number, max: number) => Math.floor(between(min, max + 1));

  const machine = pick(MACHINES);
  const shiftId = `SIM-${100 + (Math.abs(Math.trunc(seed)) % 900)}`;

  // 1. Обед: в середине смены (11:00…12:30), 30 минут
  const lunchStart = pick([3 * 3600, 3.5 * 3600, 4 * 3600, 4.5 * 3600]);
  const lunchEnd = lunchStart + LUNCH_SECONDS;

  // 2. Остановки: 2–4 эпизода. Не пересекаются с обедом, друг с другом
  //    (минимальный зазор 25 минут — между ними станок успевает поработать)
  //    и заканчиваются не позже 15:15, чтобы после них оставался блок работы.
  const stopCount = intBetween(2, 4);
  const stops: Array<{ start: number; duration: number; template: StopTemplate }> = [];
  for (let i = 0; i < stopCount; i++) {
    for (let attempt = 0; attempt < 60; attempt++) {
      const duration = intBetween(12, 55) * 60;
      const maxStart = 7 * 3600 + 45 * 60 - duration;
      const start = intBetween(40 * 60, maxStart);
      const end = start + duration;
      const overlapsLunch = start < lunchEnd && end > lunchStart;
      const tooClose = stops.some(
        (s) => !(start > s.start + s.duration + 25 * 60 || s.start > end + 25 * 60),
      );
      if (!overlapsLunch && !tooClose) {
        stops.push({ start, duration, template: pick(STOP_TEMPLATES) });
        break;
      }
    }
  }
  stops.sort((a, b) => a.start - b.start);

  // 3. Лента состояний: RUN между остановками и обедом.
  //    Идентификаторы повторяют конвенцию завода: S01-R0 / S01-D0 / S01-B,
  //    у остановки, её сообщения станка и заметки мастера — общий номер
  //    (D0 ↔ A0 ↔ N0), именно по нему движок связывает доказательства.
  interface Block {
    kind: 'RUN' | 'STOP' | 'BREAK';
    start: number;
    seconds: number;
    recordId: string;
    template?: StopTemplate;
  }
  const blocks: Block[] = [];
  const events: Array<{ at: number; seconds: number; kind: 'STOP' | 'BREAK'; template?: StopTemplate }> = [
    ...stops.map((s) => ({ at: s.start, seconds: s.duration, kind: 'STOP' as const, template: s.template })),
    { at: lunchStart, seconds: LUNCH_SECONDS, kind: 'BREAK' as const },
  ].sort((x, y) => x.at - y.at);

  let cursor = 0;
  let runNo = 0;
  let stopNo = 0;
  for (const e of events) {
    if (e.at > cursor) {
      blocks.push({ kind: 'RUN', start: cursor, seconds: e.at - cursor, recordId: `${shiftId}-R${runNo++}` });
    }
    blocks.push({
      kind: e.kind,
      start: e.at,
      seconds: e.seconds,
      recordId: e.kind === 'STOP' ? `${shiftId}-D${stopNo++}` : `${shiftId}-B`,
      template: e.template,
    });
    cursor = e.at + e.seconds;
  }
  if (cursor < SHIFT_SECONDS) {
    blocks.push({ kind: 'RUN', start: cursor, seconds: SHIFT_SECONDS - cursor, recordId: `${shiftId}-R${runNo++}` });
  }

  const states: StateInterval[] = blocks.map((b) => {
    const state: MachineState = b.kind;
    return {
      recordId: b.recordId,
      start: iso(b.start),
      end: iso(b.start + b.seconds),
      state,
      durationSeconds: b.seconds,
    };
  });

  // 4. Сообщения станка и заметки мастера для каждой остановки.
  //    Тайминги как в реальных данных: сообщение приходит сразу после начала
  //    остановки (+7 с), заметка мастер пишет следом (+60 с) до конца простоя.
  const messages: MachineMessage[] = [];
  const notes: OperatorNote[] = [];
  const intended: GeneratedShift['intended'] = [];
  let msgNo = 0;
  let noteNo = 0;
  for (const b of blocks) {
    if (b.kind !== 'STOP' || !b.template) continue;
    messages.push({
      recordId: `${shiftId}-A${msgNo++}`,
      time: iso(b.start + 7),
      message: b.template.message,
    });
    notes.push({
      recordId: `${shiftId}-N${noteNo++}`,
      start: iso(b.start + 60),
      end: iso(b.start + b.seconds),
      comment: b.template.note,
    });
    intended.push({ stateId: b.recordId, category: b.template.intended });
  }

  // 5. Циклы: выпуск во время RUN. Часть времени тратится «впустую» без записи
  //    в журнал состояний (мелкие замедления, как в реальных данных, где
  //    производительность ниже 100 %), плюс 1–2 выраженных эпизода замедленных
  //    циклов — для детектора findSlowEpisodes в engine.ts.
  const cycles: CycleRecord[] = [];
  const runBlocks = blocks.filter((b) => b.kind === 'RUN');
  const slowPlanned = intBetween(1, 2);
  const slowIn = new Set<number>();
  for (let i = 0; i < slowPlanned; i++) slowIn.add(intBetween(0, runBlocks.length - 1));

  let cycleNo = 0;
  runBlocks.forEach((b, idx) => {
    const ideal = machine.cycleSeconds;
    const coverage = between(0.86, 0.97); // доля времени блока, занятая циклами
    const budget = b.start + b.seconds * coverage;
    // Эпизод замедления: окно циклов внутри блока
    const slowLen = slowIn.has(idx) ? intBetween(15, 60) : 0;
    const slowExtra = slowLen > 0 ? intBetween(4, 15) : 0;
    const slowStart = slowLen > 0 ? intBetween(0, 40) : -1;

    let t = b.start;
    let i = 0;
    while (t + ideal <= budget) {
      const dur = i >= slowStart && i < slowStart + slowLen ? ideal + slowExtra : ideal;
      if (t + dur > b.start + b.seconds) break; // цикл не должен залезть на остановку
      cycleNo += 1;
      cycles.push({ cycleNo, end: iso(t + dur), durationSeconds: dur, produced: machine.cavities });
      t += dur;
      i += 1;
    }
  });

  // 6. Сводка ОТК и сменное задание: согласованы с циклами, как на заводе.
  const produced = cycles.reduce((s, c) => s + c.produced, 0);
  const rejected = Math.max(1, Math.round(produced * between(0.02, 0.06)));
  const good = produced - rejected;
  const targetGood = Math.round((good * between(0.92, 1.05)) / 10) * 10;
  const quality: QualityRecord = { scope: 'whole_shift', produced, rejected };

  const info: ShiftInfo = {
    machineId: machine.machineId,
    shiftId,
    product: machine.product,
    start: iso(0),
    end: iso(SHIFT_SECONDS),
    plannedSeconds: SHIFT_SECONDS - LUNCH_SECONDS,
    idealCycleSeconds: machine.cycleSeconds,
    activeCavities: machine.cavities,
    targetGood,
  };

  const plannedBreaks: PlannedBreak[] = [{ start: iso(lunchStart), end: iso(lunchEnd) }];

  // Сценарий для подписи в интерфейсе: какие категории генератор заложил
  const scenario = [...new Set(intended.map((i) => i.category))].join(' · ');

  const data: ShiftData = { info, states, plannedBreaks, quality, messages, notes, cycles };
  return { seed, data, intended, scenario };
}
