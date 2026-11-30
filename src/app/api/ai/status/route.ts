// GET /api/ai/status — доступна ли локальная LLM (Ollama) для классификации причин.

import { NextResponse } from 'next/server';
import { getAiStatus, resetAiCooldown } from '@/lib/oee/ai';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  // ?refresh=1 — пользователь нажал «Проверить снова» после запуска Ollama:
  // сбрасываем паузу, иначе статус ещё минуту оставался бы «недоступен»
  const refresh = new URL(request.url).searchParams.get('refresh');
  if (refresh) resetAiCooldown();

  const status = await getAiStatus();
  return NextResponse.json(status);
}
