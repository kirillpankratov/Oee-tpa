// Доменные типы решения «Разбор смены ТПА / OEE».
// Все длительности внутри движка считаются в секундах, наружу отдаются в минутах.

export type MachineState = 'RUN' | 'STOP' | 'BREAK' | 'NO_SIGNAL';

export interface ShiftInfo {
  machineId: string;
  shiftId: string;
  product: string;
  /** Начало смены (ISO-строка с таймзоной, как в исходном CSV) */
  start: string;
  /** Конец смены */
  end: string;
  /** Плановое время смены БЕЗ перерывов, секунды */
  plannedSeconds: number;
  /** Идеальная длительность одного цикла, секунды */
  idealCycleSeconds: number;
  /** Активных гнёзд в форме */
  activeCavities: number;
  /** Сменное задание: сколько годных изделий нужно выпустить */
  targetGood: number;
}

export interface StateInterval {
  recordId: string;
  start: string;
  end: string;
  state: MachineState;
  /** Длительность интервала, секунды */
  durationSeconds: number;
}

export interface PlannedBreak {
  start: string;
  end: string;
}

export interface QualityRecord {
  scope: 'whole_shift' | 'observed_cycles_only';
  produced: number;
  rejected: number;
}

export interface MachineMessage {
  recordId: string;
  time: string;
  message: string;
}

export interface OperatorNote {
  recordId: string;
  start: string;
  end: string;
  comment: string;
}

export interface CycleRecord {
  cycleNo: number;
  end: string;
  durationSeconds: number;
  produced: number;
}

/** Сырые данные одной смены, собранные из 7 CSV-файлов */
export interface ShiftData {
  info: ShiftInfo;
  states: StateInterval[];
  plannedBreaks: PlannedBreak[];
  quality: QualityRecord;
  messages: MachineMessage[];
  notes: OperatorNote[];
  cycles: CycleRecord[];
}

/** Категории причин простоя, определённые кейсом */
export type StopCategory = 'поломка' | 'переналадка' | 'ожидание сырья' | 'иное' | 'на уточнение';

export const CONFIRMED_CATEGORIES: StopCategory[] = ['поломка', 'переналадка', 'ожидание сырья', 'иное'];

export interface StopEvidence {
  message: MachineMessage | null;
  note: OperatorNote | null;
}

/** Вердикт классификатора по одной остановке */
export interface StopVerdict {
  /** Вероятная причина */
  category: StopCategory;
  /** Уверенность: high — оба источника согласны, medium — один источник, none — нет сигнала */
  confidence: 'high' | 'medium' | 'none';
  /** Короткое человеческое объяснение вывода */
  explanation: string;
  /** Какие именно фрагменты записей сработали (для прозрачности перед жюри) */
  matchedNote?: string;
  matchedMessage?: string;
}

/** Остановка с привязанными записями и вердиктом классификатора */
export interface StopRecord {
  state: StateInterval;
  /** Длительность, минуты */
  minutes: number;
  evidence: StopEvidence;
  /** Текущий (действующий) вердикт — с учётом решения мастера, если оно есть */
  verdict: StopVerdict;
  /** Что предложила система до вмешательства мастера (категория) */
  aiCategory: StopCategory;
  /** Источник предложения: llm (модель на сервере), browser-llm (модель в браузере) или rules (правила-фолбэк) */
  source: 'llm' | 'rules' | 'browser-llm';
  /** Категория, подтверждённая мастером (если подтверждал) */
  confirmedCategory?: StopCategory;
  /** Кто принял решение: ai (ещё не подтверждено) или operator (подтвердил/исправил) */
  decidedBy: 'ai' | 'operator';
}

export interface OeeMetrics {
  /** Доступность, 0..1 */
  availability: number;
  /** Производительность, 0..1 */
  performance: number;
  /** Качество, 0..1 */
  quality: number;
  /** OEE = A × P × Q, 0..1 */
  oee: number;
}

/** Эпизод замедленных циклов: станок работал медленнее идеального */
export interface SlowEpisode {
  firstCycle: number;
  lastCycle: number;
  /** Сколько циклов длится эпизод */
  cycles: number;
  /** Самый медленный цикл в эпизоде, секунды */
  minDurationSeconds: number;
  /** Суммарные потери: сумма (длительность − идеальная) по циклам эпизода, секунды */
  lostSeconds: number;
}

/** Полный расчёт одной смены */
export interface ShiftAnalysis {
  info: ShiftInfo;
  /** Служебное: применялись ли серверные вердикты LLM (кэш разбора разделяет варианты) */
  aiVerdictsApplied?: boolean;
  /** Плановое время, минуты (смена минус обед) */
  plannedMinutes: number;
  /** Суммарный простой по STOP-интервалам, минуты */
  stopMinutes: number;
  /** Время работы (план минус простои), минуты */
  runMinutes: number;
  /** Незапланированные минуты без сигнала (обрыв связи) — расчёт помечается неполным */
  unknownMinutes: number;
  /** Перерыв по расписанию, минуты */
  breakMinutes: number;
  metrics: OeeMetrics | null;
  /** Годных выпущено (произведено минус брак) */
  goodUnits: number;
  /** Брак */
  rejectedUnits: number;
  /** Всего произведено */
  producedUnits: number;
  /** Недовыпуск против сменного задания (может быть отрицательным = перевыполнение) */
  shortfall: number;
  stops: StopRecord[];
  states: StateInterval[];
  /** true, если в смене есть минуты без данных (NO_SIGNAL) — A/P/Q/OEE не публикуем */
  incomplete: boolean;
  /** Эпизоды замедленных циклов (станок тратил больше идеального времени) */
  slowEpisodes: SlowEpisode[];
  /** Суммарные потери от замедленных циклов, минуты */
  slowLostMinutes: number;
}
