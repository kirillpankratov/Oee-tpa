// POST /api/assistant/chat — чат-помощник по интерфейсу приложения.
//
// ИЗОЛЯЦИЯ ДАННЫХ: маршрут намеренно не импортирует loader.ts, engine.ts
// и вообще ничего не читает из каталога data/. На вход — только текст
// вопроса пользователя (до 500 символов), на выходе — ответ справочного
// бота. Производственные данные (состояния, ошибки, цифры смен) не могут
// попасть в промпт модели, потому что у маршрута их просто нет.
// Спросить у бота о конкретном станке можно — он вежливо откажется.

import { NextResponse } from 'next/server';
import { answerQuestion, type HistoryTurn } from '@/lib/oee/assistant';

export const dynamic = 'force-dynamic';

const MAX_QUESTION_LENGTH = 500;
const MAX_HISTORY_TURNS = 10;

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    message?: string;
    history?: Array<{ role?: string; content?: string }>;
  } | null;
  const question = (body?.message ?? '').trim();

  if (!question) {
    return NextResponse.json({ error: 'Пустой вопрос' }, { status: 400 });
  }
  if (question.length > MAX_QUESTION_LENGTH) {
    return NextResponse.json(
      { error: `Вопрос слишком длинный — максимум ${MAX_QUESTION_LENGTH} символов` },
      { status: 400 },
    );
  }

  // История переписки — только текстовые реплики чата, без производственных
  // данных (их в чате просто нет). Валидируем и ограничиваем объём.
  const history: HistoryTurn[] = (body?.history ?? [])
    .filter(
      (t): t is { role: 'user' | 'assistant'; content: string } =>
        (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string',
    )
    .slice(-MAX_HISTORY_TURNS);

  const answer = await answerQuestion(question, history);
  return NextResponse.json(answer);
}
