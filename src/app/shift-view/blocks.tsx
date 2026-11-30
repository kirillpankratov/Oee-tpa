'use client';

// Блоки вкладки «Разбор смены»: OEE, выпуск, простои по причинам,
// лента состояний, методика расчёта. Каждый блок — отдельный компонент,
// данные приходят готовыми из API; формулы здесь не дублируются —
// только поясняют, что и где считается (engine.ts, simulator.ts).

import { useMemo } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import {
  TriangleAlert,
  CircleCheck,
  Wrench,
  Package,
  GaugeCircle,
} from 'lucide-react';
import { CATEGORY_BAR, CATEGORY_STYLES, STATE_BAR, STATE_LABEL, fmtPct, fmtTime, theoreticalMaxUnits } from '@/lib/oee/ui-styles';
import type { ShiftAnalysisWithCategories } from './types';

export function LoadingSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Загрузка разбора смены">
      <Skeleton className="h-28 w-full" />
      <div className="grid gap-4 md:grid-cols-3">
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
      </div>
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

export function OeeBlock({ analysis }: { analysis: ShiftAnalysisWithCategories }) {
  const m = analysis.metrics!;
  const slowNote =
    analysis.slowLostMinutes > 0
      ? ` · в том числе потери от замедленных циклов: ${analysis.slowLostMinutes} мин`
      : '';
  return (
    <div className="grid gap-4 md:grid-cols-4">
      <Card className="md:col-span-1 flex flex-col justify-center items-center py-6">
        <CardDescription>OEE смены</CardDescription>
        <div className="text-5xl font-bold tracking-tight text-emerald-400">{fmtPct(m.oee)}</div>
        <CardDescription className="mt-2">
          {m.oee >= 0.85 ? 'высокая эффективность' : m.oee >= 0.7 ? 'есть резервы' : 'критично низкая'}
        </CardDescription>
      </Card>

      <Card className="md:col-span-3">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Из чего складывается OEE</CardTitle>
          <CardDescription>OEE = Доступность × Производительность × Качество</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <FactorRow
            title="Доступность"
            value={m.availability}
            detail={`${analysis.runMinutes} из ${analysis.plannedMinutes} мин работы · простой ${analysis.stopMinutes} мин`}
          />
          <FactorRow
            title="Производительность"
            value={m.performance}
            detail={`фактическая скорость против идеального цикла${slowNote}`}
          />
          <FactorRow
            title="Качество"
            value={m.quality}
            detail={`${analysis.goodUnits} годных из ${analysis.producedUnits} произведённых · брак ${analysis.rejectedUnits} шт`}
          />
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground md:col-span-4 -mt-1">
        Откуда цифры: время — из states.csv (интервалы состояний станка) и shifts.csv (план смены,
        идеальный цикл, гнёзда); выпуск и брак — из quality.csv. Формулы и расчёт — одна функция
        computeOeeMetrics в src/lib/oee/engine.ts (OEE = A × P × Q). Решение мастера перераспределяет
        минуты простоя по причинам, но само OEE не меняет: простой уже случился.
      </p>
    </div>
  );
}

function FactorRow({ title, value, detail }: { title: string; value: number; detail: string }) {
  return (
    <div>
      <div className="flex justify-between items-baseline mb-1">
        <span className="font-medium">{title}</span>
        <span className="font-semibold tabular-nums">{fmtPct(value)}</span>
      </div>
      <Progress value={value * 100} className="h-2 [&>div]:bg-emerald-600" aria-label={`${title}: ${fmtPct(value)}`} />
      <p className="text-xs text-muted-foreground mt-1">{detail}</p>
    </div>
  );
}

export function ProductionBlock({ analysis }: { analysis: ShiftAnalysisWithCategories }) {
  const maxUnits = theoreticalMaxUnits(analysis.plannedMinutes, analysis.info.idealCycleSeconds, analysis.info.activeCavities);
  return (
    <div className="space-y-2">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
      <MetricCard
        icon={<GaugeCircle className="h-4 w-4" />}
        label="Теоретический максимум"
        value={`${maxUnits} шт`}
        sub={`если бы вся смена шла идеальными циклами (${analysis.plannedMinutes} мин × ${analysis.info.activeCavities} гнёзда / ${analysis.info.idealCycleSeconds} с)`}
      />
      <MetricCard icon={<Package className="h-4 w-4" />} label="Сменное задание" value={`${analysis.info.targetGood} шт`} sub="годных изделий по плану" />
      <MetricCard
        icon={<CircleCheck className="h-4 w-4 text-emerald-400" />}
        label="Принято годных"
        value={`${analysis.goodUnits} шт`}
        sub={`произведено ${analysis.producedUnits} шт, брак ${analysis.rejectedUnits} шт`}
      />
      <MetricCard
        icon={<TriangleAlert className={`h-4 w-4 ${analysis.shortfall > 0 ? 'text-red-400' : 'text-emerald-400'}`} />}
        label="Недовыпуск"
        value={`${analysis.shortfall} шт`}
        sub={analysis.shortfall > 0 ? `до задания · теор. максимум ${maxUnits} шт` : 'задание выполнено'}
      />
      <MetricCard
        icon={<Wrench className="h-4 w-4" />}
        label="Время"
        value={`${analysis.runMinutes} / ${analysis.plannedMinutes} мин`}
        sub={`работа / план · простой ${analysis.stopMinutes} мин`}
      />
      </div>
      <p className="text-xs text-muted-foreground">
        Откуда цифры: задание, цикл и гнёзда — из shifts.csv; произведено и брак — из quality.csv
        (scope whole_shift — по всей смене). Годные = произведено − брак, недовыпуск = задание − годные
        (engine.ts, analyzeShift); теоретический максимум = план × гнёзда / цикл (theoreticalMaxUnits
        в ui-styles.ts).
      </p>
    </div>
  );
}

function MetricCard({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string; sub: string }) {
  return (
    <Card>
      <CardContent className="pt-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          {icon}
          {label}
        </div>
        <div className="text-2xl font-semibold mt-1 tabular-nums">{value}</div>
        <div className="text-xs text-muted-foreground mt-1">{sub}</div>
      </CardContent>
    </Card>
  );
}

export function CategoryMinutesBlock({ analysis }: { analysis: ShiftAnalysisWithCategories }) {
  const entries = Object.entries(analysis.categoryMinutes).sort((a, b) => b[1] - a[1]);
  const confirmed = entries
    .filter(([cat]) => cat !== 'на уточнение')
    .reduce((sum, [, min]) => sum + min, 0);
  const pending = analysis.categoryMinutes['на уточнение'] ?? 0;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Простои по причинам</CardTitle>
        <CardDescription>
          Минуты пересчитываются после каждого решения мастера. Подтверждено причин: {confirmed} мин
          {pending > 0 && ` · ждут уточнения: ${pending} мин`}. Суммарный простой не меняется —
          {analysis.stopMinutes} мин, на OEE перераспределение не влияет.
          Категории назначает классификатор (classifier.ts по messages.csv и notes.csv), а
          подтверждённые мастером решения хранятся в БД (SQLite, таблица StopDecision) и
          суммируются функцией minutesByCategory (engine.ts).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {entries.length === 0 && (
          <p className="text-sm text-muted-foreground">Остановок в смене нет — простои по причинам равны нулю.</p>
        )}
        {entries.map(([cat, min]) => (
          <div key={cat}>
            <div className="flex justify-between text-sm mb-1">
              <Badge className={`border ${CATEGORY_STYLES[cat] ?? ''}`}>{cat}</Badge>
              <span className="font-semibold tabular-nums">{min} мин</span>
            </div>
            <div className="h-2 rounded-full bg-muted overflow-hidden">
              <div
                className={`h-full rounded-full ${CATEGORY_BAR[cat] ?? 'bg-zinc-400'}`}
                style={{ width: `${analysis.stopMinutes > 0 ? (min / analysis.stopMinutes) * 100 : 0}%` }}
              />
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function Timeline({ analysis }: { analysis: ShiftAnalysisWithCategories }) {
  const startS = Date.parse(analysis.info.start) / 1000;
  const endS = Date.parse(analysis.info.end) / 1000;
  const total = endS - startS;

  // Часовые деления по локальному времени станка: берём стартовое время из
  // ISO-строки данных и прибавляем по часу, не завязываясь на таймзону сервера
  const hours = useMemo(() => {
    const hm = analysis.info.start.match(/T(\d{2}):(\d{2})/);
    const baseMin = hm ? Number(hm[1]) * 60 + Number(hm[2]) : 0;
    const out: { pct: number; label: string }[] = [];
    const ticks = Math.floor(total / 3600) + 1;
    for (let i = 0; i < ticks; i++) {
      const minutesOfDay = (baseMin + i * 60) % (24 * 60);
      const hh = String(Math.floor(minutesOfDay / 60)).padStart(2, '0');
      const mm = String(minutesOfDay % 60).padStart(2, '0');
      out.push({ pct: (i * 3600 / total) * 100, label: `${hh}:${mm}` });
    }
    return out;
  }, [analysis.info.start, total]);

  const legend = Object.entries(STATE_LABEL);

  return (
    <div>
      <div className="relative h-8 w-full rounded-md overflow-hidden border bg-muted" role="img"
        aria-label="Лента состояний станка за смену">
        {analysis.states.map((s) => {
          const left = ((Date.parse(s.start) / 1000 - startS) / total) * 100;
          const width = ((s.durationSeconds) / total) * 100;
          return (
            <div
              key={s.recordId}
              className={`absolute top-0 bottom-0 ${STATE_BAR[s.state]}`}
              style={{ left: `${left}%`, width: `${width}%` }}
              title={`${STATE_LABEL[s.state]}: ${fmtTime(s.start)}–${fmtTime(s.end)} (${Math.round(s.durationSeconds / 60)} мин)`}
            />
          );
        })}
      </div>
      <div className="relative h-4 mt-0.5 text-[10px] text-muted-foreground">
        {hours.map((h, i) => (
          <span key={i} className="absolute -translate-x-1/2" style={{ left: `${h.pct}%` }}>
            {h.label}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1 text-xs text-muted-foreground">
        {legend.map(([k, v]) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span className={`inline-block h-2.5 w-2.5 rounded-sm ${STATE_BAR[k]}`} /> {v}
          </span>
        ))}
      </div>
    </div>
  );
}

export function MethodBlock({ analysis }: { analysis: ShiftAnalysisWithCategories }) {
  const m = analysis.metrics;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Методика расчёта</CardTitle>
        <CardDescription>Полная прозрачность: любую цифру можно пересчитать вручную</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="grid gap-2 sm:grid-cols-2">
          <MethodRow
            label="Плановое время"
            formula="смена − перерыв по расписанию"
            value={`${Math.round((Date.parse(analysis.info.end) - Date.parse(analysis.info.start)) / 60000)} − ${analysis.breakMinutes} = ${analysis.plannedMinutes} мин`}
          />
          <MethodRow
            label="Время работы"
            formula="плановое время − простои"
            value={`${analysis.plannedMinutes} − ${analysis.stopMinutes} = ${analysis.runMinutes} мин`}
          />
          {m && (
            <>
              <MethodRow
                label="Доступность"
                formula="время работы / плановое время"
                value={`${analysis.runMinutes} / ${analysis.plannedMinutes} = ${fmtPct(m.availability)}`}
              />
              <MethodRow
                label="Производительность"
                formula="идеальное время / фактическое время работы"
                value={`${(analysis.producedUnits * analysis.info.idealCycleSeconds / analysis.info.activeCavities / 3600).toFixed(2).replace('.', ',')} ч / ${(analysis.runMinutes / 60).toFixed(2).replace('.', ',')} ч = ${fmtPct(m.performance)}`}
              />
              <MethodRow
                label="Качество"
                formula="годные / произведено"
                value={`${analysis.goodUnits} / ${analysis.producedUnits} = ${fmtPct(m.quality)}`}
              />
              <MethodRow
                label="OEE"
                formula="доступность × производительность × качество"
                value={fmtPct(m.oee)}
              />
              {analysis.slowEpisodes.length > 0 && (
                <MethodRow
                  label="Замедленные циклы"
                  formula="подряд идущие циклы медленнее идеального"
                  value={`${analysis.slowEpisodes.length} эпизодов · потери ${analysis.slowLostMinutes} мин`}
                />
              )}
            </>
          )}
        </div>
        <Separator />
        <p className="text-xs text-muted-foreground">
          Идеальное время одного изделия = длительность цикла ({analysis.info.idealCycleSeconds} с) / число
          активных гнёзд ({analysis.info.activeCavities}). Идеальное время смены = произведённые изделия ×
          идеальное время изделия.
        </p>
      </CardContent>
    </Card>
  );
}

function MethodRow({ label, formula, value }: { label: string; formula: string; value: string }) {
  return (
    <div className="rounded-md border p-3">
      <div className="font-medium">{label}</div>
      <div className="text-xs text-muted-foreground mt-0.5">{formula}</div>
      <div className="mt-1 tabular-nums font-medium text-foreground">{value}</div>
    </div>
  );
}
