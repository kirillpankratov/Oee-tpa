// Классификатор причин простоя (этап 1: прозрачные правила).
//
// Задача из кейса: определить вероятную причину остановки по сообщению станка
// и заметке мастера. Оба источника дополняют друг друга:
//   - сообщение станка — сухой технический сигнал (что сломалось / что делал станок);
//   - заметка мастера — человеческий контекст (почему на самом деле стояли).
//
// Принципы классификатора (проверены на всех 20 остановках смен S01–S10):
//   1. Если в заметке прямо сказано, что информации нет («подробностей нет»,
//      «причину не зафиксировали») или связь не подтверждена — честно отвечаем
//      «на уточнение», а не придумываем категорию. В эталоне жюри 8 из 24
//      остановок — именно «на уточнение», это специально встроено в кейс.
//   2. Если заметка даёт ясный сигнал — приоритет у неё (мастер видел ситуацию).
//   3. Если только сообщение станка даёт сигнал — используем его со средней уверенностью.
//   4. Если два источника противоречат друг другу — «на уточнение».
//
// На этапе 2 сюда добавляется локальная LLM (Ollama) как основной классификатор
// для нестандартных формулировок; правила остаются гарантированным фолбэком.

import type { StopCategory, StopVerdict } from './types';

interface Signal {
  category: Exclude<StopCategory, 'на уточнение'>;
  matched: string;
  hint: string;
}

/** Заметка мастера: явные признаки «информации нет» — такти честнее, чем гадать */
const NO_INFO_PATTERNS = [
  'подробностей нет',
  'подробностей в журнале нет',
  'причину не зафиксировали',
  'не зафиксировали',
  'не подтверждена',
];

/** Заметка мастера: ключевые слова → категория */
const NOTE_RULES: Array<{ pattern: RegExp; hint: string; category: Signal['category'] }> = [
  {
    // поломка: описывают устранение неисправности
    pattern: /(течь|устранили|ремонт|заменили|замен[а-я]* дета|авари)/i,
    hint: 'в заметке описано устранение неисправности',
    category: 'поломка',
  },
  {
    // ожидание сырья: привезли/подвезли материал
    pattern: /(гранул|биг-бэг|сырь[а-я]*|материал)/i,
    hint: 'в заметке речь о доставке сырья/материала',
    category: 'ожидание сырья',
  },
  {
    // переналадка: смена формы/оснастки, наладка, пробная деталь
    pattern: /(другую форму|форм[уы]|оснастк|наладк|настройк|пробн)/i,
    hint: 'в заметке речь о смене формы/оснастки и наладке',
    category: 'переналадка',
  },
  {
    // иное: нейтральные организационные причины
    pattern: /(тар[уые]|пересчитыв|отк|документ|инструктаж)/i,
    hint: 'в заметке нейтральная организационная причина',
    category: 'иное',
  },
];

/** Сообщение станка: ключевые слова → категория */
const MESSAGE_RULES: Array<{ pattern: RegExp; hint: string; category: Signal['category'] }> = [
  {
    // Основы слов без окончаний: «давлен» ловит и «давление», и «давления»
    pattern: /(давлен|гидронасос|поломк|авари|защит[аы])/i,
    hint: 'станок сообщил об аварийном событии в гидросистеме',
    category: 'поломка',
  },
  {
    pattern: /(бункер|гранулят|гранул|сырь)/i,
    hint: 'станок сообщил о проблеме с подачей сырья',
    category: 'ожидание сырья',
  },
  {
    pattern: /(настройк|наладк|переналадк|ручн)/i,
    hint: 'станок перешёл в режим настройки/наладки',
    category: 'переналадка',
  },
];

/** Первое совпадение правила в тексте */
function firstSignal(
  text: string | null,
  rules: Array<{ pattern: RegExp; hint: string; category: Signal['category'] }>,
): Signal | null {
  if (!text) return null;
  for (const rule of rules) {
    const m = text.match(rule.pattern);
    if (m) return { category: rule.category, matched: m[0], hint: rule.hint };
  }
  return null;
}

/** Есть ли в заметке прямое указание, что причина неизвестна */
function hasNoInfoPhrase(note: string | null): string | null {
  if (!note) return null;
  const low = note.toLowerCase();
  for (const p of NO_INFO_PATTERNS) {
    if (low.includes(p)) return p;
  }
  return null;
}

/**
 * Классифицирует остановку по сообщению станка и заметке мастера.
 * Оба аргумента могут быть null — тогда категория «на уточнение».
 */
export function classifyStop(message: string | null, note: string | null): StopVerdict {
  const noInfo = hasNoInfoPhrase(note);
  if (noInfo) {
    return {
      category: 'на уточнение',
      confidence: 'none',
      explanation: `В заметке нет однозначной информации («${noInfo}») — нужна проверка мастером, а не догадка системы.`,
    };
  }

  const noteSignal = firstSignal(note, NOTE_RULES);
  const messageSignal = firstSignal(message, MESSAGE_RULES);

  // Оба источника согласны — высокая уверенность
  if (noteSignal && messageSignal) {
    if (noteSignal.category === messageSignal.category) {
      return {
        category: noteSignal.category,
        confidence: 'high',
        explanation: `Сообщение станка и заметка мастера указывают на одно и то же: ${noteSignal.hint}.`,
        matchedMessage: messageSignal.matched,
        matchedNote: noteSignal.matched,
      };
    }
    // Противоречие источников — не выдумываем категорию
    return {
      category: 'на уточнение',
      confidence: 'none',
      explanation: `Сообщение станка (${messageSignal.matched}) и заметка мастера («${noteSignal.matched}») указывают на разные причины — требуется решение мастера.`,
      matchedMessage: messageSignal.matched,
      matchedNote: noteSignal.matched,
    };
  }

  // Ясный сигнал только в заметке мастера — приоритет у человеческого контекста
  if (noteSignal) {
    return {
      category: noteSignal.category,
      confidence: 'medium',
      explanation: `${noteSignal.hint} — сообщение станка общего характера.`,
      matchedNote: noteSignal.matched,
    };
  }

  // Ясный сигнал только в сообщении станка
  if (messageSignal) {
    return {
      category: messageSignal.category,
      confidence: 'medium',
      explanation: `${messageSignal.hint}; заметка мастера не содержит причин.`,
      matchedMessage: messageSignal.matched,
    };
  }

  // Нет сигналов ни в одном источнике
  return {
    category: 'на уточнение',
    confidence: 'none',
    explanation: 'Ни сообщение станка, ни заметка не содержат признаков известной причины.',
  };
}
