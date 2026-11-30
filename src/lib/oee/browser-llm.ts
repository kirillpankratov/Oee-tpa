// ИИ прямо в браузере (WebLLM): настоящая языковая модель работает
// на машине пользователя внутри вкладки браузера (WebGPU).
//
// Зачем это нужно: жюри открывает проект и не обязано ничего устанавливать.
// Кнопка «Включить ИИ в браузере» скачивает модель с CDN Hugging Face
// (один раз, кэшируется в браузере) — и дальше классификация причин и
// чат-помощник идут на этой же локальной нейросети, только локальнее некуда.
//
// Примечание: идентификаторы ниже — внутренние имена каталога моделей WebLLM,
// в интерфейсе они не показываются (пользователь видит просто «нейросеть»).
// Принципы те же, что у серверного варианта (ai.ts):
//   - строго разрешённые категории, JSON-ответ, валидация каждого поля;
//   - при противоречии источников или нехватке данных — «на уточнение»;
//   - если модель недоступна (нет WebGPU, слабое устройство) — интерфейс
//     честно об этом сообщает и работает по правилам (classifier.ts).

import type { StopCategory, StopVerdict } from './types';
import { CONFIRMED_CATEGORIES } from './types';

// Предпочтение: средняя модель — хорошее качество русского при скромном размере (~1,1 ГБ).
// Если устройство слабое — берём компактную 0.6B. Список моделей есть в предустановленном конфиге WebLLM.
// Эта же модель обслуживает чат-помощника (см. chatInBrowser).
const MODEL_PREFERENCE = [
  'Qwen3-1.7B-q4f16_1-MLC',
  'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
] as const;

// Минимальная модель для слабых ноутбуков (кнопка «маленькая модель»)
export const BROWSER_LLM_LITE_MODEL = 'Qwen3-0.6B-q4f16_1-MLC';

export const DEFAULT_BROWSER_MODEL = MODEL_PREFERENCE[0];

type EngineLike = {
  chat: {
    completions: {
      create: (opts: Record<string, unknown>) => Promise<{ choices: Array<{ message: { content: string } }> }>;
    };
  };
};

let enginePromise: Promise<EngineLike> | null = null;
let loadedModel: string | null = null;
const verdictCache = new Map<string, StopVerdict>();

/** Одна реплика в чате с моделью (роли OpenAI-совместимые) */
export interface ChatTurn {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Есть ли в этом браузере WebGPU (обязательное требование WebLLM) */
export function isWebGpuSupported(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator;
}

export function isBrowserAiReady(): boolean {
  return loadedModel !== null && enginePromise !== null;
}

export function browserAiModel(): string | null {
  return loadedModel;
}

/**
 * Загружает модель в браузер. onProgress получает процент 0..100 и текст этапа.
 * Повторный вызов возвращает уже созданный движок (модель кэшируется браузером).
 */
export async function initBrowserLLM(
  onProgress?: (percent: number, text: string) => void,
  modelId: string = DEFAULT_BROWSER_MODEL,
): Promise<{ ok: true; model: string } | { ok: false; error: string }> {
  if (!isWebGpuSupported()) {
    return { ok: false, error: 'В этом браузере нет WebGPU. Нужен Chrome или Edge свежей версии.' };
  }
  if (enginePromise && loadedModel === modelId) {
    return { ok: true, model: loadedModel };
  }

  enginePromise = (async () => {
    const webllm = await import('@mlc-ai/web-llm');
    return await webllm.CreateMLCEngine(modelId, {
      initProgressCallback: (report: { progress: number; text: string }) => {
        const pct = Math.round(Math.min(100, Math.max(0, report.progress * 100)));
        onProgress?.(pct, report.text);
      },
    }) as unknown as EngineLike;
  })();

  try {
    await enginePromise;
    loadedModel = modelId;
    return { ok: true, model: modelId };
  } catch (err) {
    enginePromise = null;
    loadedModel = null;
    const message = err instanceof Error ? err.message : String(err);
    // Сырое сообщение WebGPU английское и техническое — переводим в человеческое
    const friendly = /gpu|webgpu/i.test(message)
      ? 'В этом браузере или на этом устройстве нет поддержки WebGPU. Откройте проект в свежем Chrome или Edge — и кнопка сработает.'
      : `Не удалось загрузить модель: ${message}`;
    return { ok: false, error: friendly };
  }
}

/**
 * Свободный чат с браузерной нейросетью — используется чат-помощником.
 * История переписки передаётся целиком, поэтому модель помнит контекст диалога.
 *
 * Защита от «мыслей»: модели иногда начинают отвечать рассуждениями (часто на
 * английском). Здесь три барьера: (1) промпт с /no_think, (2) вырезание блоков
 * размышлений и поиск русского ответа, (3) языковой контроль — если ответ
 * англоязычный, модель просится переписать по-русски, иначе фолбэк на сервер/правила.
 */
export async function chatInBrowser(
  messages: ChatTurn[],
  opts?: { temperature?: number; maxTokens?: number },
): Promise<string | null> {
  if (!enginePromise || !loadedModel || messages.length === 0) return null;

  let engine: EngineLike;
  try {
    engine = await enginePromise;
  } catch {
    return null;
  }

  const ask = async (turns: ChatTurn[], maxTokens: number): Promise<string | null> => {
    try {
      const res = await engine.chat.completions.create({
        messages: turns,
        temperature: opts?.temperature ?? 0.5,
        max_tokens: maxTokens,
      });
      const raw = res.choices?.[0]?.message?.content ?? '';
      return extractRussianAnswer(raw);
    } catch {
      return null;
    }
  };

  // Попытка 1 — обычный запрос
  const first = await ask(messages, opts?.maxTokens ?? 700);
  if (first && first.length >= 2) return first.slice(0, 1500);

  // Попытка 2 — жёсткая инструкция «сразу ответ по-русски, без размышлений»
  const retry = await ask(
    [
      ...messages,
      {
        role: 'user',
        content:
          'Продолжай и сразу напиши финальный ответ на русском языке — без размышлений, '
          + 'без анализа задачи и без английского текста. /no_think',
      },
    ],
    500,
  );
  return retry ? retry.slice(0, 1500) : null;
}

const CYRILLIC_RE = /[\u0400-\u04FF]/g;
const LATIN_RE = /[A-Za-z]/g;

function countMatches(text: string, re: RegExp): number {
  return (text.match(re) ?? []).length;
}

/** Вытаскивает из ответа модели готовый русский текст (экспортировано для автотеста) */
export function extractRussianAnswer(raw: string): string | null {
  let text = raw
    .includes('</think>')
      ? raw.slice(raw.lastIndexOf('</think>') + '</think>'.length)
      : raw
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        // Незакрытый <think> — модель потратила лимит токенов на размышления:
        // ответа нет, считаем вывод пустым
        .replace(/<think>[\s\S]*$/gi, '');
  text = text
    .replace(/<\/?(?:think|thinking)>/gi, '')
    .trim();

  const cyr = countMatches(text, CYRILLIC_RE);
  const lat = countMatches(text, LATIN_RE);
  // Норма: русская речь с редкими латинскими словами (OEE, CSV, WebGPU)
  if (cyr >= 20 && cyr >= lat) return text;

  // В размышлениях мог затеряться русский ответ — ищем русские абзацы в сыром выводе
  const russianBlocks = raw
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => {
      const c = countMatches(line, CYRILLIC_RE);
      const l = countMatches(line, LATIN_RE);
      return c >= 10 && c >= l;
    });
  if (russianBlocks.length > 0) {
    return russianBlocks.join('\n').trim();
  }

  return null;
}

/** Тот же промпт, что у серверного варианта — единство методики для жюри */
function buildPrompt(message: string | null, note: string | null): string {
  const categories = [...CONFIRMED_CATEGORIES, 'на уточнение'].join(', ');
  return [
    'Ты помогаешь мастеру производства разбирать простои станка (термопластавтомата).',
    'Определи вероятную причину остановки по сообщению станка и заметке мастера.',
    `Допустимые категории (только они): ${categories}.`,
    'Правила: если сообщение и заметка противоречат друг другу или информации недостаточно — отвечай «на уточнение», не выдумывай причину.',
    'Ответь строго одной строкой в формате JSON без пояснений. Без рассуждений, сразу ответ. /no_think',
    '{"category":"<категория>","confidence":"high|medium|none","explanation":"<объяснение одним предложением по-русски>"}',
    '',
    `Сообщение станка: ${message ?? '— отсутствует —'}`,
    `Заметка мастера: ${note ?? '— отсутствует —'}`,
  ].join('\n');
}

function parseModelAnswer(raw: string): StopVerdict | null {
  try {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    const obj = JSON.parse(raw.slice(start, end + 1)) as {
      category?: string;
      confidence?: string;
      explanation?: string;
    };
    const allowed: StopCategory[] = [...CONFIRMED_CATEGORIES, 'на уточнение'];
    if (!obj.category || !allowed.includes(obj.category as StopCategory)) return null;
    const confidence =
      obj.confidence === 'high' || obj.confidence === 'medium' ? obj.confidence : 'none';
    const explanation =
      (obj.explanation ?? '').trim().slice(0, 200) ||
      'Причина определена языковой моделью в браузере.';
    return { category: obj.category as StopCategory, confidence, explanation };
  } catch {
    return null;
  }
}

/**
 * Классификация одной остановки браузерной моделью.
 * Возвращает null, если модель не готова или ответ неразборчив —
 * вызывающий код оставляет вердикт правил.
 */
export async function classifyInBrowser(
  message: string | null,
  note: string | null,
): Promise<StopVerdict | null> {
  if (!enginePromise || !loadedModel) return null;

  const cacheKey = `${message ?? ''}||${note ?? ''}`;
  const cached = verdictCache.get(cacheKey);
  if (cached) return cached;

  let engine: EngineLike;
  try {
    engine = await enginePromise;
  } catch {
    return null;
  }

  try {
    const res = await engine.chat.completions.create({
      messages: [{ role: 'user', content: buildPrompt(message, note) }],
      temperature: 0,
      max_tokens: 200,
    });
    const raw = res.choices?.[0]?.message?.content ?? '';
    const verdict = parseModelAnswer(raw);
    if (verdict) verdictCache.set(cacheKey, verdict);
    return verdict;
  } catch {
    return null;
  }
}
