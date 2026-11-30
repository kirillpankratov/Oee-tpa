'use client';

// Эмулятор ТПА: живая трансляция смены в систему.
//
// Панель опрашивает /api/emulator-chunk и показывает,
// как события смены поступают в OEE-систему по мере «работы» станка:
// лента состояний заполняется в реальном времени, журнал остановок
// пополняется с вердиктом классификатора, счётчик выпуска растёт,
// в конце смены приходит сводка ОТК и считается итоговый OEE.
//
// Важно: панель не знает будущее — она реагирует только на уже пришедшие
// события, как настоящая система на заводе.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Bot, CircleCheck, CircleHelp, Gauge, Play, Square } from 'lucide-react';
import { classifyStop } from '@/lib/oee/classifier';
import { classifyInBrowser, isBrowserAiReady } from '@/lib/oee/browser-llm';
import { computeOeeMetrics } from '@/lib/oee/engine';
import { STATE_BAR, STATE_LABEL, fmtPct, fmtTime } from '@/lib/oee/ui-styles';
import type { StopVerdict } from '@/lib/oee/types';

interface TapeSegment {
  recordId: string;
  state: string;
  minutes: number;
  start: string;
}

interface JournalEntry {
  recordId: string;
  start: string;
  end: string;
  minutes: number;
  message: string | null;
  note: string | null;
  verdict: StopVerdict;
  source: 'rules' | 'browser-llm';
}

interface LogLine {
  time: string;
  text: string;
}

interface Totals {
  plannedMinutes: number;
  stopMinutes: number;
  produced: number;
  rejected: number;
  targetGood: number;
  idealCycleSeconds: number;
  activeCavities: number;
}

const SPEED_OPTIONS = [
  { value: '100', label: '×100 — смена за ~5 минут' },
  { value: '150', label: '×150 — смена за ~3 минуты' },
  { value: '300', label: '×300 — смена за ~1,5 минуты' },
];

export default function EmulatorPanel() {
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState('150');
  const [clock, setClock] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState(0);
  const [tape, setTape] = useState<TapeSegment[]>([]);
  const [journal, setJournal] = useState<JournalEntry[]>([]);
  const [log, setLog] = useState<LogLine[]>([]);
  const [produced, setProduced] = useState(0);
  const [current, setCurrent] = useState<string>('Ждём запуска');
  const [totals, setTotals] = useState<Totals | null>(null);
  const [finalOee, setFinalOee] = useState<{
    availability: number;
    performance: number;
    quality: number;
    oee: number;
    good: number;
    shortfall: number;
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  const pushLog = useCallback((time: string, text: string) => {
    setLog((lines) => [...lines.slice(-80), { time: fmtTime(time), text }]);
  }, []);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [log]);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
    setCurrent('Остановлено');
  }, []);

  const handleEvent = useCallback(
    async (ev: Record<string, unknown>) => {
      switch (ev.type as string) {
        case 'shift_start': {
          const info = ev.info as { plannedSeconds: number; idealCycleSeconds: number; activeCavities: number; targetGood: number; start: string };
          setTotals({
            plannedMinutes: Math.round(info.plannedSeconds / 60),
            stopMinutes: 0,
            produced: 0,
            rejected: 0,
            targetGood: info.targetGood,
            idealCycleSeconds: info.idealCycleSeconds,
            activeCavities: info.activeCavities,
          });
          setClock(info.start);
          setCurrent('Смена началась');
          pushLog(info.start, 'Смена началась, станок на связи');
          break;
        }
        case 'state': {
          const seg: TapeSegment = {
            recordId: ev.recordId as string,
            state: ev.state as string,
            minutes: ev.minutes as number,
            start: ev.start as string,
          };
          setTape((t) => [...t, seg]);
          setCurrent(STATE_LABEL[seg.state] ?? seg.state);
          pushLog(seg.start, `Состояние: ${STATE_LABEL[seg.state] ?? seg.state} (${seg.minutes} мин)`);
          if (seg.state === 'STOP') {
            // Классифицируем причину по пришедшим в событии сообщениям и заметке
            let verdict = classifyStop((ev.message as string | null) ?? null, (ev.note as string | null) ?? null);
            let source: JournalEntry['source'] = 'rules';
            if (isBrowserAiReady()) {
              const llm = await classifyInBrowser((ev.message as string | null) ?? null, (ev.note as string | null) ?? null);
              if (llm) {
                verdict = llm;
                source = 'browser-llm';
              }
            }
            const entry: JournalEntry = {
              recordId: seg.recordId,
              start: seg.start,
              end: ev.end as string,
              minutes: seg.minutes,
              message: (ev.message as string | null) ?? null,
              note: (ev.note as string | null) ?? null,
              verdict,
              source,
            };
            setJournal((j) => [...j, entry]);
            setTotals((tt) => (tt ? { ...tt, stopMinutes: tt.stopMinutes + seg.minutes } : tt));
          }
          break;
        }
        case 'message': {
          pushLog(ev.time as string, `Сообщение станка: «${ev.text as string}»`);
          break;
        }
        case 'note': {
          pushLog(ev.time as string, `Заметка мастера: «${ev.text as string}»`);
          break;
        }
        case 'cycles': {
          const producedNow = ev.produced as number;
          setProduced((p) => p + producedNow);
          setTotals((tt) => (tt ? { ...tt, produced: tt.produced + producedNow } : tt));
          setClock(ev.till as string);
          pushLog(ev.till as string, `Выпущено изделий: +${producedNow} (циклов: ${ev.count as number})`);
          break;
        }
        case 'otk': {
          const rejected = ev.rejected as number;
          const producedTotal = ev.produced as number;
          setTotals((tt) => (tt ? { ...tt, produced: producedTotal, rejected } : tt));
          setProduced(producedTotal);
          pushLog(ev.time as string, `Сводка ОТК: произведено ${producedTotal}, брак ${rejected}`);
          break;
        }
        case 'shift_end': {
          pushLog(ev.time as string, 'Смена закончилась');
          abortRef.current?.abort();
          abortRef.current = null;
          setRunning(false);
          setCurrent('Смена завершена');
          break;
        }
        default:
          break;
      }
    },
    [pushLog],
  );

  // Опрос чанков: обычные JSON-запросы вместо длинного потока — работает
  // через любой прокси и на бессерверных платформах
  const start = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;

    setRunning(true);
    setTape([]);
    setJournal([]);
    setLog([]);
    setProduced(0);
    setTotals(null);
    setFinalOee(null);
    setClock(null);
    setProgressPct(0);
    setCurrent('Подключаемся к станку…');

    const run = async () => {
      let cursor = 0;
      let anchor: number | null = null;
      try {
        while (!signal.aborted) {
          const params = new URLSearchParams({ speed, cursor: String(cursor) });
          if (anchor !== null) params.set('startedAt', String(anchor));
          const res = await fetch(`/api/emulator-chunk?${params}`, { signal, cache: 'no-store' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const chunk = (await res.json()) as {
            startedAt: number;
            cursor: number;
            done: boolean;
            shiftId: string;
            events: Record<string, unknown>[];
          };
          if (signal.aborted) return;
          if (anchor === null) {
            anchor = chunk.startedAt;
            pushLog('—', `Подключено к эмулятору: смена ${chunk.shiftId}, ускорение ×${speed}`);
          }
          for (const ev of chunk.events) {
            if (signal.aborted) return;
            await handleEvent(ev);
          }
          cursor = chunk.cursor;
          if (chunk.done) return;
          await new Promise((r) => setTimeout(r, 500));
        }
      } catch {
        if (!signal.aborted) {
          setRunning(false);
          setCurrent('Связь со станком потеряна');
        }
      }
    };
    void run();
  }, [handleEvent, pushLog, speed]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Прогресс смены: сколько минут смены «прошло» по ленте
  const shiftMinutesDone = tape.reduce((s, seg) => s + seg.minutes, 0);
  const plannedMinutes = totals?.plannedMinutes ?? 480;
  useEffect(() => {
    setProgressPct(Math.min(100, Math.round((shiftMinutesDone / plannedMinutes) * 100)));
  }, [shiftMinutesDone, plannedMinutes]);

  // Итоговый расчёт OEE по полученным событиям — те же формулы, что и в
  // основном движке (computeOeeMetrics из engine.ts): цифры совпадают с
  // контрольным расчётом, потому что считаются одной и той же функцией
  useEffect(() => {
    if (!totals || totals.rejected === 0 && totals.produced === 0) return;
    const metrics = computeOeeMetrics({
      plannedMinutes: totals.plannedMinutes,
      stopMinutes: totals.stopMinutes,
      producedUnits: totals.produced,
      rejectedUnits: totals.rejected,
      idealCycleSeconds: totals.idealCycleSeconds,
      activeCavities: totals.activeCavities,
    });
    if (!metrics) return;
    setFinalOee({
      availability: metrics.availability,
      performance: metrics.performance,
      quality: metrics.quality,
      oee: metrics.oee,
      good: totals.produced - totals.rejected,
      shortfall: totals.targetGood - (totals.produced - totals.rejected),
    });
  }, [totals]);

  const tapeWidth = (seg: TapeSegment) => `${(seg.minutes / plannedMinutes) * 100}%`;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Эмулятор ТПА — смена приходит в систему вживую</CardTitle>
          <CardDescription>
            Эмулятор воспроизводит смену S01 в ускоренном времени и передаёт события
            работы, остановок и выпуска в систему в порядке их возникновения.
            Система ниже реагирует только на уже пришедшие события — как настоящая на заводе.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            {!running ? (
              <Button onClick={start}>
                <Play className="h-4 w-4 mr-1" /> Запустить смену
              </Button>
            ) : (
              <Button variant="outline" onClick={stop}>
                <Square className="h-4 w-4 mr-1" /> Остановить
              </Button>
            )}
            <Select value={speed} onValueChange={setSpeed}>
              <SelectTrigger className="w-[280px]" aria-label="Скорость эмуляции">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SPEED_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Badge variant={running ? 'default' : 'outline'} className={running ? 'bg-emerald-600' : ''}>
              {current}
            </Badge>
            {isBrowserAiReady() && (
              <Badge variant="outline" className="border-emerald-500/40 bg-emerald-500/10 text-emerald-300">
                <Bot className="h-3.5 w-3.5 mr-1" /> причины классифицирует нейросеть в браузере
              </Badge>
            )}
          </div>

          {/* Часы смены и прогресс */}
          <div className="space-y-1.5">
            <div className="flex justify-between text-sm text-muted-foreground">
              <span>Сменное время: {clock ? fmtTime(clock) : '—'}</span>
              <span>{progressPct} % смены</span>
            </div>
            <Progress value={progressPct} className="h-2" />
          </div>

          {/* Лента состояний — заполняется по мере поступления событий */}
          <div className="space-y-1.5">
            <div className="h-9 rounded-md border bg-muted overflow-hidden flex">
              {tape.map((seg) => (
                <div
                  key={seg.recordId}
                  className={`h-full ${STATE_BAR[seg.state] ?? 'bg-muted'} border-r border-white/40`}
                  style={{ width: tapeWidth(seg) }}
                  title={`${fmtTime(seg.start)} · ${STATE_LABEL[seg.state]} · ${seg.minutes} мин`}
                />
              ))}
            </div>
            <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
              {Object.entries(STATE_LABEL).map(([k, v]) => (
                <span key={k} className="inline-flex items-center gap-1">
                  <span className={`inline-block h-2.5 w-2.5 rounded-sm ${STATE_BAR[k]}`} /> {v}
                </span>
              ))}
            </div>
          </div>

          {/* Живые счётчики */}
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-lg border bg-muted/40 p-3">
              <div className="text-xs text-muted-foreground">Выпущено изделий</div>
              <div className="text-xl font-semibold tabular-nums">{produced}</div>
            </div>
            <div className="rounded-lg border bg-muted/40 p-3">
              <div className="text-xs text-muted-foreground">Простой по событиям</div>
              <div className="text-xl font-semibold tabular-nums">{totals?.stopMinutes ?? 0} мин</div>
            </div>
            <div className="rounded-lg border bg-muted/40 p-3">
              <div className="text-xs text-muted-foreground">Остановок в журнале</div>
              <div className="text-xl font-semibold tabular-nums">{journal.length}</div>
            </div>
            <div className="rounded-lg border bg-muted/40 p-3">
              <div className="text-xs text-muted-foreground">Сменное задание</div>
              <div className="text-xl font-semibold tabular-nums">{totals?.targetGood ?? '—'}</div>
            </div>
          </div>

          {/* Итог по событиям — появляется в конце смены */}
          {finalOee && (
            <div className="rounded-lg border-emerald-500/40 bg-emerald-500/10 border p-4 space-y-2">
              <div className="font-medium text-emerald-300 inline-flex items-center gap-2">
                <CircleCheck className="h-4 w-4" /> Итог смены по полученным событиям
              </div>
              <div className="grid gap-2 sm:grid-cols-5 text-sm text-emerald-300">
                <div>Доступность: <b>{fmtPct(finalOee.availability)}</b></div>
                <div>Производительность: <b>{fmtPct(finalOee.performance)}</b></div>
                <div>Качество: <b>{fmtPct(finalOee.quality)}</b></div>
                <div>OEE: <b>{fmtPct(finalOee.oee)}</b></div>
                <div>Годные: <b>{finalOee.good}</b>, недовыпуск: <b>{finalOee.shortfall}</b></div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Журнал остановок, пополняемый событиями */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Журнал остановок — заполняется событиями</CardTitle>
            <CardDescription>Причина названа классификатором по сообщению станка и заметке мастера</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {journal.length === 0 && (
              <p className="text-sm text-muted-foreground">Пока остановок не поступало.</p>
            )}
            {journal.map((j) => (
              <div key={j.recordId} className="rounded-lg border p-3 space-y-2 bg-muted/40">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="destructive" className="font-semibold">
                    {fmtTime(j.start)}–{fmtTime(j.end)}
                  </Badge>
                  <span className="text-sm font-semibold tabular-nums">{j.minutes} мин</span>
                  <Badge className={`border ${j.verdict.category === 'на уточнение' ? 'bg-violet-500/15 text-violet-300 border-violet-500/40' : 'bg-red-500/15 text-red-300 border-red-500/40'}`}>
                    {j.verdict.category}
                  </Badge>
                  <span className="ml-auto text-xs text-muted-foreground inline-flex items-center gap-1">
                    <Gauge className="h-3.5 w-3.5" />
                    {j.source === 'browser-llm' ? 'нейросеть в браузере' : 'правила'}
                  </span>
                </div>
                <div className="text-sm flex gap-2">
                  {j.verdict.category === 'на уточнение' ? (
                    <CircleHelp className="h-4 w-4 mt-0.5 shrink-0 text-violet-400" />
                  ) : (
                    <CircleCheck className="h-4 w-4 mt-0.5 shrink-0 text-emerald-400" />
                  )}
                  <span>{j.verdict.explanation}</span>
                </div>
                {(j.message || j.note) && (
                  <div className="text-xs text-muted-foreground space-y-0.5">
                    {j.message && <div>Станок: «{j.message}»</div>}
                    {j.note && <div>Мастер: «{j.note}»</div>}
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Лента сырых событий */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Поток событий от эмулятора</CardTitle>
            <CardDescription>Каждая строка — событие, пришедшее в систему в этот момент смены</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="rounded-lg border bg-zinc-950 text-zinc-100 p-3 font-mono text-xs h-[360px] overflow-y-auto">
              {log.length === 0 && <div className="text-zinc-500">Ожидание запуска эмулятора…</div>}
              {log.map((line, i) => (
                <div key={i} className="py-0.5">
                  <span className="text-emerald-400">{line.time}</span> {line.text}
                </div>
              ))}
              <div ref={logEndRef} />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
