'use client';

// Корневой экран приложения: шапка с выбором смены и статусом ИИ, вкладки
// («Разбор смены», «Сводка», «Эмулятор ТПА», «Симуляция смены»), демо-режим «за 60 секунд»
// и финальное окно демо. Содержимое вкладок живёт в отдельных модулях:
//   shift-view/dashboard.tsx — компоновка разбора смены (+ shift-view/blocks.tsx,
//   shift-view/stop-card.tsx), summary-view.tsx — сводка, emulator-panel.tsx — эмулятор,
//   synthetic-panel.tsx — симуляция выдуманной смены (генератор: shift-generator.ts).
// Данные приходят из /api/shifts, /api/shifts/[id], /api/summary и /api/ai/status.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  Factory,
  TriangleAlert,
  Bot,
  Play,
  Square,
  X,
  RotateCcw,
} from 'lucide-react';
import EmulatorPanel from './emulator-panel';
import SummaryView from './summary-view';
import SyntheticPanel from './synthetic-panel';
import AssistantChat from './assistant-chat';
import { ActionPlanCard } from './action-plan';
import { Dashboard } from './shift-view/dashboard';
import { LoadingSkeleton } from './shift-view/blocks';
import { AdminBar } from './shift-view/admin-bar';
import type { ShiftAnalysisWithCategories } from './shift-view/types';
import { fmtPct } from '@/lib/oee/ui-styles';
import { minutesByCategory } from '@/lib/oee/engine';
import { computeActions, type ActionItem, type ShiftLite } from '@/lib/oee/simulator';
import { getRoleCapabilities, isRole, ROLE_LABELS, ROLE_STORAGE_KEY, type Role } from '@/lib/oee/roles';
import {
  classifyInBrowser,
  initBrowserLLM,
  isWebGpuSupported,
  DEFAULT_BROWSER_MODEL,
  BROWSER_LLM_LITE_MODEL,
} from '@/lib/oee/browser-llm';

interface ShiftSummary {
  shiftId: string;
  machineId: string;
  product: string;
  start: string;
  end: string;
  targetGood: number;
  goodUnits: number;
  shortfall: number;
  oee: number | null;
  incomplete: boolean;
}

interface AiStatus {
  available: boolean;
  model: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Ключ localStorage: какую браузерную модель включали в последний раз —
// при следующем открытии сайта она восстанавливается из кэша сама
const BROWSER_AI_PREF_KEY = 'oee-browser-ai-model';

interface DemoFinale {
  shiftId: string;
  oee: number | null;
  shortfall: number;
  actions: ActionItem[];
  shiftCount: number;
}

export default function ShiftDashboard() {
  const [shifts, setShifts] = useState<ShiftSummary[]>([]);
  const [selected, setSelected] = useState<string>('S01');
  // Демонстрационный переключатель ролей — без логина, только в UI (см. roles.ts):
  // Мастер разбирает остановки, Админ обслуживает систему. По умолчанию — Мастер.
  const [role, setRole] = useState<Role>('master');
  const capabilities = getRoleCapabilities(role);
  useEffect(() => {
    const saved = window.localStorage.getItem(ROLE_STORAGE_KEY);
    if (isRole(saved)) setRole(saved);
  }, []);
  const switchRole = useCallback((next: Role) => {
    setRole(next);
    try {
      window.localStorage.setItem(ROLE_STORAGE_KEY, next);
    } catch {
      /* приватный режим — роль просто не сохранится между открытиями */
    }
  }, []);
  const [analysis, setAnalysis] = useState<ShiftAnalysisWithCategories | null>(null);
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [checkingAi, setCheckingAi] = useState(false);
  // Управляемые табы — нужны демо-режиму для автопрогона сценария
  const [tab, setTab] = useState<string>('shift');
  // «Демо за 60 секунд»: running — идёт автопрогон, finale — итоговое окно
  const [demoPhase, setDemoPhase] = useState<'idle' | 'running'>('idle');
  const [demoStep, setDemoStep] = useState('');
  const [finale, setFinale] = useState<DemoFinale | null>(null);
  const demoAbort = useRef(false);
  // ИИ в браузере (WebLLM): loading — идёт загрузка модели, ready — можно классифицировать
  const [browserAi, setBrowserAi] = useState<{
    phase: 'off' | 'loading' | 'ready' | 'error';
    progress: number;
    progressText: string;
    model: string;
    error: string | null;
    /** true — модель восстанавливается из кэша сама, без нажатия кнопки */
    auto: boolean;
  }>({ phase: 'off', progress: 0, progressText: '', model: '', error: null, auto: false });
  // Ref нужен, чтобы классифицировать смены после загрузки модели не перерисовывая всё заново
  const browserAiReadyRef = useRef(false);
  const analysisRef = useRef<ShiftAnalysisWithCategories | null>(null);
  useEffect(() => {
    analysisRef.current = analysis;
  }, [analysis]);
  const [loading, setLoading] = useState(true);
  const loadingRef = useRef(true);
  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);
  const [error, setError] = useState<string | null>(null);

  // Список смен + статус ИИ
  useEffect(() => {
    fetch('/api/shifts')
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.shifts) && d.shifts.length > 0) {
          setShifts(d.shifts);
          setSelected(d.shifts[0].shiftId);
        } else {
          setError('В каталоге data/ не найдено ни одной смены.');
        }
      })
      .catch(() => setError('Не удалось загрузить список смен.'));
    fetch('/api/ai/status')
      .then((r) => r.json())
      .then(setAiStatus)
      .catch(() => setAiStatus({ available: false, model: '' }));
  }, []);

  // «Проверить снова» после установки Ollama: refresh=1 сбрасывает паузу на сервере
  const recheckAi = useCallback(() => {
    setCheckingAi(true);
    fetch('/api/ai/status?refresh=1')
      .then((r) => r.json())
      .then(setAiStatus)
      .catch(() => undefined)
      .finally(() => setCheckingAi(false));
  }, []);

  /** Уточняет вердикты браузерной нейросетью БЕЗ блокировки интерфейса.
   *  Решение мастера остаётся последним словом: категорию, которую он подтвердил, не трогаем,
   *  но «Предложение системы» обновляем на вердикт нейросети.
   *  onUpdate вызывается после каждой классифицированной остановки — карточки
   *  обновляются по одной, пока вкладка уже открыта и работает. */
  const applyBrowserVerdicts = useCallback(
    async (
      a: ShiftAnalysisWithCategories,
      onUpdate?: (partial: ShiftAnalysisWithCategories) => void,
    ): Promise<ShiftAnalysisWithCategories> => {
      const stops = [...a.stops];
      for (let i = 0; i < stops.length; i++) {
        const stop = stops[i];
        const verdict = await classifyInBrowser(
          stop.evidence.message?.message ?? null,
          stop.evidence.note?.comment ?? null,
        );
        if (!verdict) continue;
        stops[i] =
          stop.decidedBy === 'operator'
            ? {
                ...stop,
                aiCategory: verdict.category,
                source: 'browser-llm',
                verdict: { ...stop.verdict, explanation: verdict.explanation },
              }
            : { ...stop, verdict, aiCategory: verdict.category, source: 'browser-llm' };
        // Промежуточное состояние: часть карточек уже с вердиктом нейросети,
        // остальные пока с вердиктом правил — интерфейс обновляется плавно
        if (onUpdate) {
          onUpdate({ ...a, stops: [...stops], categoryMinutes: minutesByCategory(stops) });
        }
      }
      return { ...a, stops, categoryMinutes: minutesByCategory(stops) };
    },
    [],
  );

  /** Кнопка «Включить ИИ в браузере» (или авто-восстановление при открытии сайта):
   *  грузит модель (из кэша — быстро) и сразу классифицирует текущую смену */
  const enableBrowserAi = useCallback(
    async (modelId: string, opts?: { auto?: boolean }) => {
      if (!isWebGpuSupported()) {
        setBrowserAi((s) => ({
          ...s,
          phase: 'error',
          error: 'В этом браузере нет WebGPU. Откройте проект в свежем Chrome или Edge.',
        }));
        return;
      }
      setBrowserAi({
        phase: 'loading',
        progress: 0,
        progressText: opts?.auto
          ? 'Восстанавливаем модель из кэша браузера…'
          : 'Готовим загрузку…',
        model: modelId,
        error: null,
        auto: Boolean(opts?.auto),
      });
      const result = await initBrowserLLM(
        (percent, text) =>
          setBrowserAi((s) =>
            s.phase === 'loading' ? { ...s, progress: percent, progressText: text } : s,
          ),
        modelId,
      );
      if (!result.ok) {
        if (opts?.auto) {
          // Автовосстановление не удалось (нет сети, модель не скачана) — тихо
          // возвращаемся к правилам, без красной ошибки: кнопки остаются на месте
          window.localStorage.removeItem(BROWSER_AI_PREF_KEY);
          setBrowserAi({ phase: 'off', progress: 0, progressText: '', model: '', error: null, auto: false });
          return;
        }
        setBrowserAi((s) => ({ ...s, phase: 'error', error: result.error, auto: false }));
        return;
      }
      // Запоминаем выбор — при следующем открытии сайта модель вернётся сама
      try {
        window.localStorage.setItem(BROWSER_AI_PREF_KEY, modelId);
      } catch {
        /* приватный режим — просто включим вручную в следующий раз */
      }
      browserAiReadyRef.current = true;
      setBrowserAi({ phase: 'ready', progress: 100, progressText: '', model: result.model, error: null, auto: false });
      // Классифицируем уже загруженную смену (если она есть) — карточки обновятся по одной
      const current = analysisRef.current;
      if (current) {
        const shiftId = current.info.shiftId;
        const stillOnShift = () => analysisRef.current?.info.shiftId === shiftId;
        let lastFlush = 0;
        applyBrowserVerdicts(current, (partial) => {
          if (!stillOnShift()) return;
          const now = Date.now();
          if (now - lastFlush > 350) {
            lastFlush = now;
            setAnalysis(partial);
          }
        }).then((updated) => {
          if (stillOnShift()) setAnalysis(updated);
        });
      }
    },
    [applyBrowserVerdicts],
  );

  // Автовосстановление: если нейросеть включали раньше — поднимаем её сами при открытии.
  // Модель лежит в кэше браузера, повторная загрузка из интернета не нужна: секунды.
  // Запуск отложен до 1,5 с: сначала рисуем вкладку «Разбор смены», нейросеть не
  // должна конкурировать за ресурсы с первым рендером — иначе страница «висит».
  useEffect(() => {
    let cancelled = false;
    const saved = window.localStorage.getItem(BROWSER_AI_PREF_KEY);
    if (saved && isWebGpuSupported()) {
      const timer = setTimeout(() => {
        if (!cancelled) enableBrowserAi(saved, { auto: true });
      }, 1500);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }
  }, [enableBrowserAi]);

  const loadAnalysis = useCallback((shiftId: string) => {
    setLoading(true);
    setError(null);
    fetch(`/api/shifts/${shiftId}`)
      .then((r) => r.json())
      .then(async (d) => {
        if (d.error) {
          setError(d.error);
          return;
        }
        // Сначала показываем разбор по правилам — вкладка открывается мгновенно.
        // Нейросеть затем уточняет вердикты в фоне, карточка за карточкой.
        setAnalysis(d);
        if (browserAiReadyRef.current) {
          const shiftId = d.info.shiftId;
          const stillOnShift = () => analysisRef.current?.info.shiftId === shiftId;
          // Троттлинг: обновляем экран не чаще ~3 раз в секунду, иначе
          // каждая карточка вызывает полный перерендер и UI «дёргается»
          let lastFlush = 0;
          const updated = await applyBrowserVerdicts(d, (partial) => {
            if (!stillOnShift()) return;
            const now = Date.now();
            if (now - lastFlush > 350) {
              lastFlush = now;
              setAnalysis(partial);
            }
          });
          if (stillOnShift()) setAnalysis(updated);
        }
      })
      .catch(() => setError('Не удалось загрузить разбор смены.'))
      .finally(() => setLoading(false));
  }, [applyBrowserVerdicts]);

  useEffect(() => {
    if (!selected) return;
    // Загрузка откладывается на следующий тик — это внешняя система (сеть),
    // а не синхронный setState в теле эффекта
    const timer = setTimeout(() => loadAnalysis(selected), 0);
    return () => clearTimeout(timer);
  }, [selected, loadAnalysis]);

  const reload = useCallback(() => loadAnalysis(selected), [loadAnalysis, selected]);

  // Прогрев: как только первый разбор показан, тихо запрашиваем остальные смены —
  // сервер их считает и закэширует, переключение в выпадающем списке станет мгновенным
  const warmedRef = useRef(false);
  useEffect(() => {
    if (!analysis || shifts.length === 0 || warmedRef.current) return;
    warmedRef.current = true;
    const rest = shifts.filter((s) => s.shiftId !== analysis.info.shiftId);
    for (const s of rest) {
      fetch(`/api/shifts/${s.shiftId}`).catch(() => undefined);
    }
  }, [analysis, shifts]);

  // При смене таба возвращаем страницу к началу — и в демо, и при ручном переключении
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [tab]);

  /** Ожидание загрузки разбора смены (для автопрогона демо) */
  const waitForAnalysis = useCallback(async (shiftId: string, timeoutMs = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      if (demoAbort.current) return false;
      const a = analysisRef.current;
      if (!loadingRef.current && a && a.info.shiftId === shiftId) return true;
      await sleep(200);
    }
    return false;
  }, []);

  /** «Демо за 60 секунд»: смена S01 → мастер подтверждает причины → сводка с Парето → итог */
  const runDemo = useCallback(async () => {
    demoAbort.current = false;
    setFinale(null);
    setDemoPhase('running');
    try {
      // Шаг 1 — загрузка контрольной смены
      setDemoStep('Шаг 1 из 3 · Загружаем смену S01 и считаем OEE…');
      setTab('shift');
      setSelected('S01');
      if (!(await waitForAnalysis('S01'))) throw new Error('abort');
      await sleep(1600);
      if (demoAbort.current) throw new Error('abort');

      // Шаг 2 — мастер подтверждает причины (как в реальном разборе)
      setDemoStep('Шаг 2 из 3 · Мастер подтверждает причины остановок…');
      const stops = analysisRef.current?.stops ?? [];
      for (const stop of stops) {
        if (demoAbort.current) throw new Error('abort');
        await fetch('/api/shifts/S01/decisions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stateId: stop.state.recordId, category: stop.verdict.category }),
        });
        await sleep(700);
      }
      reload();
      if (!(await waitForAnalysis('S01'))) throw new Error('abort');
      await sleep(900);
      if (demoAbort.current) throw new Error('abort');

      // Шаг 3 — сводка и Парето потерь
      setDemoStep('Шаг 3 из 3 · Сводка по всем сменам и Парето потерь…');
      const summary = (await fetch('/api/summary').then((r) => r.json())) as {
        shifts: ShiftLite[];
      };
      setTab('summary');
      await sleep(2200);
      if (demoAbort.current) throw new Error('abort');

      const liteShifts = summary.shifts;
      const current = analysisRef.current;
      setDemoStep('');
      setDemoPhase('idle');
      setFinale({
        shiftId: current?.info.shiftId ?? 'S01',
        oee: current?.metrics?.oee ?? null,
        shortfall: current?.shortfall ?? 0,
        actions: computeActions(liteShifts),
        shiftCount: liteShifts.length,
      });
    } catch {
      setDemoStep('');
      setDemoPhase('idle');
    }
  }, [reload, waitForAnalysis]);

  const stopDemo = useCallback(() => {
    demoAbort.current = true;
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-background">
      {/* Шапка — тёмная сталь с сигнальной янтарной полосой, как маркировка оборудования */}
      <header className="bg-zinc-900 border-b-4 border-amber-500">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-4 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 mr-auto">
              <div className="rounded-lg bg-amber-500 p-2 text-zinc-950">
                <Factory className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-lg font-semibold leading-tight text-white">Разбор смены ТПА</h1>
                <p className="text-sm text-zinc-400 leading-tight">
                  OEE, причины простоя и решение мастера
                </p>
              </div>
            </div>
            {browserAi.phase === 'ready' ? (
              <Badge
                variant="outline"
                className="border-emerald-300 bg-emerald-50 text-emerald-800"
              >
                <Bot className="h-3.5 w-3.5 mr-1" />
                ИИ: нейросеть в браузере
              </Badge>
            ) : aiStatus && (
              <Badge
                variant="outline"
                className={aiStatus.available
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-border bg-muted/50 text-muted-foreground'}
              >
                <Bot className="h-3.5 w-3.5 mr-1" />
                {aiStatus.available
                  ? 'ИИ: локальная LLM (Ollama)'
                  : 'ИИ: правила (LLM не подключена)'}
              </Badge>
            )}
            <Button
              size="sm"
              onClick={demoPhase === 'running' ? stopDemo : runDemo}
              className={demoPhase === 'running' ? '' : 'bg-amber-500 text-zinc-950 hover:bg-amber-400'}
              variant={demoPhase === 'running' ? 'destructive' : 'default'}
            >
              {demoPhase === 'running' ? (
                <>
                  <Square className="h-4 w-4 mr-1" />
                  Остановить демо
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 mr-1" />
                  Демо за 60 секунд
                </>
              )}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {shifts.length > 0 && (
              <Select value={selected} onValueChange={setSelected}>
                <SelectTrigger className="w-[260px] bg-background text-foreground border-border" aria-label="Выбор смены">
                  <SelectValue placeholder="Выберите смену" />
                </SelectTrigger>
                <SelectContent>
                  {shifts.map((s) => (
                    <SelectItem key={s.shiftId} value={s.shiftId}>
                      {s.shiftId} · {s.machineId} · {s.product}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {/* Переключатель ролей: демо-режим для жюри, без пароля (см. roles.ts).
                Мастер разбирает остановки, Админ — обслуживание системы. */}
            <div
              className="inline-flex rounded-lg border border-border overflow-hidden"
              role="group"
              aria-label="Роль пользователя (демо-режим, без пароля)"
            >
              {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
                <Button
                  key={r}
                  size="sm"
                  variant={role === r ? 'default' : 'ghost'}
                  onClick={() => switchRole(r)}
                  className={
                    role === r
                      ? 'bg-amber-500 text-zinc-950 hover:bg-amber-400 rounded-none'
                      : 'text-muted-foreground hover:text-foreground rounded-none'
                  }
                  aria-pressed={role === r}
                >
                  {ROLE_LABELS[r]}
                </Button>
              ))}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-6 py-6">
        {error && (
          <Alert variant="destructive" className="mb-6">
            <TriangleAlert className="h-4 w-4" />
            <AlertTitle>Ошибка</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {/* Модель не подключена на сервере — предлагаем включить ИИ прямо здесь,
            в браузере (WebLLM), или установить Ollama. Правила тем временем работают. */}
        {browserAi.phase !== 'ready' && (
          <Alert className="mb-6 border-dashed border-border bg-card">
            <Bot className="h-4 w-4" />
            <AlertTitle>
              {browserAi.phase === 'loading' && browserAi.auto
                ? 'Возвращаем нейросеть из кэша браузера — вы уже включали её здесь'
                : 'Причины сейчас определяет собственный ИИ-модуль — экспертная система правил'}
            </AlertTitle>
            <AlertDescription className="space-y-3">
              {browserAi.phase !== 'loading' && (
                <p>
                  Свой ИИ-модуль (экспертная система правил) работает всегда, офлайн:
                  расчёт OEE, категории причин с объяснениями и решения мастера. Нейросеть —
                  опциональный контур для нестандартных формулировок: включается прямо здесь,
                  загружается в этот браузер (WebGPU) и работает локально — без интернета
                  во время разбора и без установки программ. Один раз: дальше она
                  восстанавливается из кэша сама.
                </p>
              )}

              {browserAi.phase === 'loading' ? (
                <div className="space-y-1.5">
                  <Progress value={browserAi.progress} className="h-2" />
                  <p className="text-xs text-muted-foreground">
                    {browserAi.auto ? 'Восстанавливаем' : 'Загружаем'} модель {browserAi.model} —{' '}
                    {browserAi.progress} %.
                    {browserAi.auto
                      ? ' Модель уже в кэше браузера, это займёт несколько секунд.'
                      : ' Это один раз, дальше браузер помнит её сам.'}
                  </p>
                  <p className="text-xs text-muted-foreground truncate">{browserAi.progressText}</p>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" onClick={() => enableBrowserAi(DEFAULT_BROWSER_MODEL)}>
                    <Bot className="h-4 w-4 mr-1" />
                    Включить ИИ в браузере (~1,1 ГБ, один раз)
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => enableBrowserAi(BROWSER_LLM_LITE_MODEL)}
                  >
                    Мини-модель для слабого ноутбука (~0,4 ГБ)
                  </Button>
                </div>
              )}

              {browserAi.phase === 'error' && (
                <p className="text-sm text-red-400">{browserAi.error}</p>
              )}

              {browserAi.phase !== 'loading' && (
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer">
                    Альтернатива: серверная LLM через Ollama (качественная модель на вашем компьютере)
                  </summary>
                  <ol className="list-decimal ml-5 mt-1.5 space-y-0.5">
                    <li>
                      Установите Ollama с <span className="font-medium">ollama.com</span>
                    </li>
                    <li>Выполните <code className="bg-muted rounded px-1">npm run setup:ai</code> — скрипт скачает модель (~2,5 ГБ) сам</li>
                    <li>Нажмите «Проверить снова» — бейдж в шапке станет зелёным</li>
                  </ol>
                  <div className="pt-1.5">
                    <Button variant="outline" size="sm" onClick={recheckAi} disabled={checkingAi}>
                      {checkingAi ? 'Проверяем…' : 'Проверить снова'}
                    </Button>
                  </div>
                </details>
              )}
            </AlertDescription>
          </Alert>
        )}

        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="mb-4">
            <TabsTrigger value="shift">Разбор смены</TabsTrigger>
            <TabsTrigger value="summary">Сводка по сменам</TabsTrigger>
            <TabsTrigger value="emulator">Эмулятор ТПА</TabsTrigger>
            <TabsTrigger value="synthetic">Симуляция смены</TabsTrigger>
          </TabsList>

          <TabsContent value="shift" className="space-y-6">
            {capabilities.canResetShiftDecisions && (
              <AdminBar shiftId={selected} onReset={reload} />
            )}
            {loading && <LoadingSkeleton />}
            {!loading && analysis && (
              <Dashboard analysis={analysis} onReload={reload} canConfirmStops={capabilities.canConfirmStops} />
            )}
          </TabsContent>

          <TabsContent value="summary">
            <SummaryView />
          </TabsContent>

          <TabsContent value="emulator">
            <EmulatorPanel />
          </TabsContent>

          <TabsContent value="synthetic">
            <SyntheticPanel />
          </TabsContent>
        </Tabs>
      </main>

      {/* Чат-помощник по приложению: без пропов — данные смен в него не передаются */}
      <AssistantChat />

      {/* Полоса хода демо — видна на любом табе */}
      {demoPhase === 'running' && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 rounded-full bg-zinc-900 border border-amber-500 text-amber-400 text-sm px-5 py-2.5 shadow-xl flex items-center gap-2.5 whitespace-nowrap">
          <span className="relative flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-500" />
          </span>
          {demoStep || 'Демо выполняется…'}
        </div>
      )}

      {/* Финал демо: итог смены + 3 действия на завтра */}
      {finale && (
        <div
          className="fixed inset-0 z-50 bg-zinc-950/60 flex items-start sm:items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Итог демо"
          onClick={() => setFinale(null)}
        >
          <div
            className="bg-stone-100 rounded-xl shadow-2xl max-w-2xl w-full my-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3 rounded-t-xl bg-zinc-900 border-b-4 border-amber-500 px-5 py-4">
              <div>
                <h2 className="text-lg font-semibold text-white leading-tight">Демо завершено — вот итог</h2>
                <p className="text-sm text-zinc-400 mt-0.5">
                  Разбор смены {finale.shiftId}: правила назвали причины, мастер подтвердил, сводка показала
                  топ потерь.
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="ml-auto text-zinc-400 hover:text-white"
                onClick={() => setFinale(null)}
                aria-label="Закрыть итог демо"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="p-5 space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border bg-muted/40 p-4">
                  <div className="text-sm text-muted-foreground">OEE смены {finale.shiftId}</div>
                  <div className="text-2xl font-bold tabular-nums text-emerald-400 mt-1">
                    {finale.oee != null ? fmtPct(finale.oee) : '—'}
                  </div>
                </div>
                <div className="rounded-lg border bg-muted/40 p-4">
                  <div className="text-sm text-muted-foreground">Недовыпуск смены</div>
                  <div className="text-2xl font-bold tabular-nums text-red-400 mt-1">{finale.shortfall} шт</div>
                </div>
                <div className="rounded-lg border bg-muted/40 p-4">
                  <div className="text-sm text-muted-foreground">Причины остановок</div>
                  <div className="font-semibold mt-1">подтверждены мастером</div>
                </div>
              </div>
              <ActionPlanCard actions={finale.actions} shiftCount={finale.shiftCount} compact />
              <div className="flex flex-wrap gap-2 justify-end">
                <Button
                  variant="outline"
                  onClick={() => {
                    setFinale(null);
                    runDemo();
                  }}
                >
                  <RotateCcw className="h-4 w-4 mr-1" /> Пройти ещё раз
                </Button>
                <Button onClick={() => setFinale(null)}>Закрыть — теперь покрутите ползунки сами</Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Подвал — в стиле шапки */}
      <footer className="mt-auto bg-zinc-900 border-t-4 border-amber-500">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-3 text-xs text-zinc-400">
          Прототип для хакатона KDR × Arida · данные смен считаются из CSV-файлов каталога data/ ·
          расчёт сверен с методикой кейса (смена S01: OEE 76 %) · автотест: npm run validate
          (формулы — против кейса и эталона жюри; генератор смен — на воспроизводимость)
        </div>
      </footer>
    </div>
  );
}
