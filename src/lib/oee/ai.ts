// Слой ИИ: классификация причины простоя локальной LLM через Ollama.
//
// Архитектура с двумя источниками (требование кейса — «примените готовую
// или обученную вами модель»):
//   1) Локальная LLM (Ollama, модель настраивается переменной OLLAMA_MODEL) —
//      основной классификатор, справляется с нестандартными формулировками
//      («Подача гранулята прервана»).
//   2) Правила (classifier.ts) — гарантированный фолбэк: если Ollama не запущена,
//      не ответила или вернула непонятный ответ, система продолжает работать.
//
// Всё локально и бесплатно: ни интернета, ни API-ключей на защите не нужно.
// Подключение LLM: `npm run setup:ai` — приложение обнаружит её само.

import type { StopCategory, StopVerdict } from './types';
import { CONFIRMED_CATEGORIES } from './types';

const OLLAMA_URL = process.env.OLLAMA_URL ?? 'http://localhost:11434';
const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? 'qwen3:4b';
const REQUEST_TIMEOUT_MS = 20_000;

export interface AiStatus {
  available: boolean;
  model: string;
  url: string;
}

/** Кэш вердиктов LLM: одинаковый вопрос не задаём модели дважды */
const verdictCache = new Map<string, StopVerdict>();

/** Если Ollama недоступна, не стучимся в неё минуту — API остаётся быстрым */
let ollamaDownUntil = 0;

/** Сбрасывает паузу после неудачных попыток — вызывается кнопкой «Проверить снова» */
export function resetAiCooldown(): void {
  ollamaDownUntil = 0;
}

/** Проверяет доступность локальной модели */
export async function getAiStatus(): Promise<AiStatus> {
  const available = Date.now() < ollamaDownUntil ? false : await pingOllama();
  return { available, model: OLLAMA_MODEL, url: OLLAMA_URL };
}

async function pingOllama(): Promise<boolean> {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, {
      signal: AbortSignal.timeout(1500),
    });
    return res.ok;
  } catch {
    ollamaDownUntil = Date.now() + 60_000;
    return false;
  }
}

/**
 * Классифицирует остановку с помощью LLM.
 * Возвращает null, если модель недоступна или ответ неразборчив —
 * тогда вызывающий код использует вердикт правил.
 */
export async function classifyWithLLM(
  message: string | null,
  note: string | null,
): Promise<StopVerdict | null> {
  if (Date.now() < ollamaDownUntil) return null;

  const cacheKey = `${message ?? ''}||${note ?? ''}`;
  if (verdictCache.has(cacheKey)) return verdictCache.get(cacheKey)!;

  const prompt = buildPrompt(message, note);
  const raw = await askOllama(prompt);
  if (!raw) return null;

  const parsed = parseModelAnswer(raw);
  if (!parsed) {
    // Модель ответила, но не в формате — разовый сбой, не отключаем Ollama
    return null;
  }

  const verdict: StopVerdict = {
    category: parsed.category,
    confidence: parsed.confidence,
    explanation: parsed.explanation,
  };
  verdictCache.set(cacheKey, verdict);
  return verdict;
}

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

async function askOllama(prompt: string): Promise<string | null> {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        prompt,
        stream: false,
        format: 'json',
        options: { temperature: 0, num_predict: 120 },
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { response?: string };
    return data.response ?? null;
  } catch {
    ollamaDownUntil = Date.now() + 60_000;
    return null;
  }
}

function parseModelAnswer(raw: string): {
  category: StopCategory;
  confidence: 'high' | 'medium' | 'none';
  explanation: string;
} | null {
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
    const explanation = (obj.explanation ?? '').trim().slice(0, 200) ||
      'Причина определена локальной языковой моделью.';
    return { category: obj.category as StopCategory, confidence, explanation };
  } catch {
    return null;
  }
}
