'use client';

// Плавающий чат-помощник со свободным чатом на встроенной нейросети.
//
// КАК РАБОТАЕТ (три уровня, по убыванию приоритета):
//   1) Нейросеть в браузере (WebLLM) — если пользователь включал
//      «ИИ в браузере», модель уже загружена и чат идёт прямо с ней:
//      полный контекст переписки, без сервера, мгновенно.
//   2) Серверная LLM (Ollama) — если браузерной нет, вопрос
//      уходит на /api/assistant/chat, тот обращается к локальной модели.
//   3) Встроенная справка на правилах — офлайн-фолбэк, работает всегда.
//
// ОГРАНИЧЕНИЕ ТЕМ: и в браузере, и на сервере используется один и тот же
// системный промпт (assistant-prompt.ts) — модель отвечает только на темы
// приложения и работы предприятия, на посторонние вежливо отказывается.
//
// РАЗДЕЛЕНИЕ ДОСТУПА: компонент не получает никаких пропов — ему физически
// не передаются данные смен, состояния станков и ошибки. В переписке только
// текст вопросов и ответов.

import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageCircle, X, Send, Bot, ScrollText, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { chatInBrowser, isBrowserAiReady, type ChatTurn } from '@/lib/oee/browser-llm';
import { CHAT_SYSTEM_PROMPT } from '@/lib/oee/assistant-prompt';

type MessageSource = 'browser' | 'llm' | 'faq';

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  source?: MessageSource;
}

const QUICK_QUESTIONS = [
  'Что такое OEE?',
  'Как подтвердить причину остановки?',
  'Как добавить новую смену?',
  'Кто делает переналадку на предприятии?',
];

const SOURCE_LABELS: Record<MessageSource, string> = {
  browser: 'нейросеть в браузере (WebGPU)',
  llm: 'локальная нейросеть (Ollama)',
  faq: 'встроенная справка (свой модуль, офлайн)',
};

/** История переписки → формат для модели (последние 10 реплик) */
function toChatTurns(messages: ChatMessage[]): ChatTurn[] {
  return messages
    .filter((m) => m.source !== undefined || m.role === 'user')
    .slice(-10)
    .map((m) => ({ role: m.role, content: m.text.slice(0, 400) }));
}

export default function AssistantChat() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      text:
        'Здравствуйте! Я чат-бот этого приложения на встроенной нейросети. Отвечу на вопросы про разбор ' +
        'смен, OEE, причины простоя и работу предприятия — и вообще про то, как пользоваться ' +
        'приложением. Темы у меня ограничены: приложение и производство. Конкретные состояния ' +
        'станков и цифры смен мне недоступны — они живут на вкладках, а не у меня.',
    },
  ]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, open, busy]);

  const send = useCallback(
    async (text: string) => {
      const question = text.trim();
      if (!question || busy) return;
      setInput('');

      const history = toChatTurns(messages);
      const userMsg: ChatMessage = { role: 'user', text: question };
      setMessages((m) => [...m, userMsg]);
      setBusy(true);

      try {
        let reply: string | null = null;
        let source: MessageSource | undefined;

        // Уровень 1 — нейросеть прямо в браузере (уже загружена в WebGPU)
        if (isBrowserAiReady()) {
          reply = await chatInBrowser(
            [{ role: 'system', content: CHAT_SYSTEM_PROMPT }, ...history, { role: 'user', content: question }],
            { temperature: 0.5, maxTokens: 380 },
          );
          if (reply) source = 'browser';
        }

        // Уровень 2 — серверная LLM (Ollama) / уровень 3 — правила внутри роута
        if (!reply) {
          const res = await fetch('/api/assistant/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message: question, history }),
          });
          const data = (await res.json()) as { reply?: string; source?: MessageSource; error?: string };
          reply = data.reply ?? data.error ?? 'Не удалось получить ответ.';
          source = data.source;
        }

        setMessages((m) => [...m, { role: 'assistant', text: reply!, source }]);
      } catch {
        setMessages((m) => [
          ...m,
          { role: 'assistant', text: 'Связь потеряна. Попробуйте ещё раз.' },
        ]);
      } finally {
        setBusy(false);
      }
    },
    [busy, messages],
  );

  const hasBrowserAi = typeof window !== 'undefined' && isBrowserAiReady();

  return (
    <>
      {/* Кнопка вызова — видна на всех вкладках */}
      {!open && (
        <button
          onClick={() => setOpen(true)}
          aria-label="Открыть чат-помощника"
          className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-zinc-900 border-2 border-amber-500 text-amber-400 pl-4 pr-5 py-3 shadow-xl hover:bg-zinc-800 transition-colors"
        >
          <MessageCircle className="h-5 w-5" />
          <span className="text-sm font-medium">Спросить помощника</span>
        </button>
      )}

      {open && (
        <div
          className="fixed bottom-5 right-5 z-40 w-[380px] max-w-[calc(100vw-2.5rem)] rounded-xl bg-card border-2 border-zinc-700 shadow-2xl flex flex-col overflow-hidden"
          role="dialog"
          aria-label="Чат-помощник приложения"
        >
          {/* Шапка чата — в стиле шапки приложения */}
          <div className="bg-zinc-900 border-b-4 border-amber-500 px-4 py-3 flex items-center gap-2">
            <Bot className="h-5 w-5 text-amber-400" />
            <div className="mr-auto">
              <div className="text-sm font-semibold text-white leading-tight">Помощник · нейросеть</div>
              <div className="text-xs text-zinc-400 leading-tight">
                {hasBrowserAi
                  ? 'нейросеть в браузере · темы: приложение и предприятие'
                  : 'свободный чат · темы: приложение и предприятие'}
              </div>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="text-zinc-400 hover:text-white"
              onClick={() => setOpen(false)}
              aria-label="Закрыть чат"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          {/* Лента сообщений */}
          <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-3 max-h-[460px] min-h-[240px]">
            {messages.map((m, i) => (
              <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                <div
                  className={
                    m.role === 'user'
                      ? 'max-w-[85%] rounded-lg bg-amber-500 text-zinc-950 px-3 py-2 text-sm'
                      : 'max-w-[90%] rounded-lg bg-muted border border-border px-3 py-2 text-sm space-y-1'
                  }
                >
                  <div className="whitespace-pre-wrap">{m.text}</div>
                  {m.role === 'assistant' && m.source && (
                    <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
                      {m.source === 'faq' ? (
                        <><ScrollText className="h-3 w-3" /> {SOURCE_LABELS.faq}</>
                      ) : m.source === 'browser' ? (
                        <><Sparkles className="h-3 w-3" /> {SOURCE_LABELS.browser}</>
                      ) : (
                        <><Bot className="h-3 w-3" /> {SOURCE_LABELS.llm}</>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {busy && (
              <div className="flex justify-start">
                <div className="rounded-lg bg-muted border border-border px-3 py-2 text-sm text-muted-foreground">
                  Нейросеть думает…
                </div>
              </div>
            )}
          </div>

          {/* Быстрые вопросы — пока переписка короткая */}
          {messages.length <= 2 && (
            <div className="px-4 pb-2 flex flex-wrap gap-1.5">
              {QUICK_QUESTIONS.map((q) => (
                <button
                  key={q}
                  onClick={() => send(q)}
                  disabled={busy}
                  className="text-xs rounded-full border border-border px-2.5 py-1 text-muted-foreground hover:bg-muted hover:border-zinc-500 transition-colors disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>
          )}

          {/* Ввод */}
          <form
            className="border-t border-border p-2 flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Любой вопрос про приложение или производство…"
              aria-label="Вопрос помощнику"
              maxLength={500}
              className="flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
            <Button type="submit" size="icon" disabled={busy || !input.trim()} aria-label="Отправить">
              <Send className="h-4 w-4" />
            </Button>
          </form>
        </div>
      )}
    </>
  );
}
