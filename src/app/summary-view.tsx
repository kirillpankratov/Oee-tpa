'use client';

// Сводка по всем сменам: таблица OEE/потерь и Парето простоев по причинам.
// Данные приходят из /api/summary.

import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { TriangleAlert, Banknote } from 'lucide-react';
import { CATEGORY_BAR, CATEGORY_STYLES, fmtPct } from '@/lib/oee/ui-styles';
import { aggregateMoney, computeActions, fmtKzt, type ShiftLite } from '@/lib/oee/simulator';
import { ECONOMY } from '@/lib/oee/config';
import { ActionPlanCard } from './action-plan';

interface SummaryData {
  shifts: Array<{
    shiftId: string;
    machineId: string;
    product: string;
    date: string;
    oee: number | null;
    availability: number | null;
    performance: number | null;
    quality: number | null;
    plannedMinutes: number;
    runMinutes: number;
    stopMinutes: number;
    producedUnits: number;
    theoreticalUnits: number;
    unknownMinutes: number;
    slowLostMinutes: number;
    goodUnits: number;
    targetGood: number;
    shortfall: number;
    incomplete: boolean;
    categoryMinutes: Record<string, number>;
  }>;
  pareto: Array<[string, number]>;
}

function LoadingSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Загрузка сводки">
      <Skeleton className="h-28 w-full" />
      <div className="grid gap-4 md:grid-cols-3">
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
      </div>
    </div>
  );
}

export default function SummaryView() {
  const [data, setData] = useState<SummaryData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetch('/api/summary')
        .then((r) => r.json())
        .then(setData)
        .catch(() => setError('Не удалось загрузить сводку.'));
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  if (error) return <Alert variant="destructive"><TriangleAlert className="h-4 w-4" /><AlertTitle>Ошибка</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>;
  if (!data) return <LoadingSkeleton />;

  const paretoTotal = data.pareto.reduce((sum, [, min]) => sum + min, 0);

  const liteShifts: ShiftLite[] = data.shifts.map((s) => ({
    shiftId: s.shiftId,
    oee: s.oee,
    plannedMinutes: s.plannedMinutes,
    runMinutes: s.runMinutes,
    stopMinutes: s.stopMinutes,
    producedUnits: s.producedUnits,
    goodUnits: s.goodUnits,
    shortfall: s.shortfall,
    theoreticalUnits: s.theoreticalUnits,
    categoryMinutes: s.categoryMinutes,
  }));
  const money = aggregateMoney(liteShifts);
  const actions = computeActions(liteShifts);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Все смены: OEE и потери</CardTitle>
          <CardDescription>
            Смены из каталога data/ (S01 — контрольная, S02–S10 — расширенный набор).
            Для смены с обрывом связи метрики не публикуются.
            Считает всё движок analyzeShift (src/lib/oee/engine.ts) по CSV-файлам кейса:
            shifts.csv (план, цикл, гнёзда), states.csv (простои), quality.csv (выпуск и брак);
            сводку собирает маршрут GET /api/summary.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Смена</TableHead>
                <TableHead>Станок</TableHead>
                <TableHead>Дата</TableHead>
                <TableHead className="text-right">OEE</TableHead>
                <TableHead className="text-right">Доступн.</TableHead>
                <TableHead className="text-right">Произв.</TableHead>
                <TableHead className="text-right">Качество</TableHead>
                <TableHead className="text-right">Простой</TableHead>
                <TableHead className="text-right">Медл. циклы</TableHead>
                <TableHead className="text-right">Недовыпуск</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.shifts.map((s) => (
                <TableRow key={s.shiftId}>
                  <TableCell className="font-medium">{s.shiftId}</TableCell>
                  <TableCell>{s.machineId}</TableCell>
                  <TableCell className="text-muted-foreground">{s.date}</TableCell>
                  <TableCell className="text-right font-semibold text-emerald-400">
                    {s.oee != null ? fmtPct(s.oee) : '—'}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{s.availability != null ? fmtPct(s.availability) : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.performance != null ? fmtPct(s.performance) : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.quality != null ? fmtPct(s.quality) : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {s.stopMinutes} мин{s.unknownMinutes > 0 ? ` + ${s.unknownMinutes} без связи` : ''}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {s.slowLostMinutes > 0 ? `${s.slowLostMinutes} мин` : '0'}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <span className={s.shortfall > 0 ? 'text-red-400' : 'text-emerald-400'}>
                      {s.shortfall} шт
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Парето потерь простоя по всем сменам</CardTitle>
          <CardDescription>
            С чего начинать улучшения: категории отсортированы по потерянным минутам ({paretoTotal} мин суммарно).
            Минуты по категориям — это вердикты классификатора с учётом решений мастера
            (функция minutesByCategory в engine.ts), просуммированные по всем сменам.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {data.pareto.map(([cat, min], i) => {
            const cum = data.pareto.slice(0, i + 1).reduce((sum, [, m]) => sum + m, 0);
            return (
              <div key={cat}>
                <div className="flex justify-between text-sm mb-1">
                  <span className="inline-flex items-center gap-2">
                    <Badge className={`border ${CATEGORY_STYLES[cat] ?? ''}`}>{cat}</Badge>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      накопительно {Math.round((cum / paretoTotal) * 100)} %
                    </span>
                  </span>
                  <span className="font-semibold tabular-nums">{min} мин</span>
                </div>
                <div className="h-2 rounded-full bg-muted overflow-hidden">
                  <div
                    className={`h-full rounded-full ${CATEGORY_BAR[cat] ?? 'bg-zinc-400'}`}
                    style={{ width: `${(min / paretoTotal) * 100}%` }}
                  />
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <MoneyBlock money={money} shiftCount={money.completeShifts} />
      <ActionPlanCard actions={actions} shiftCount={data.shifts.length} />
    </div>
  );
}

function MoneyBlock({
  money,
  shiftCount,
}: {
  money: ReturnType<typeof aggregateMoney>;
  shiftCount: number;
}) {
  return (
    <Card className="border-amber-500/40 bg-amber-500/10">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Banknote className="h-4 w-4 text-amber-400" />
          Потери в деньгах
        </CardTitle>
        <CardDescription>
          Минуты в отчёте — сухо, деньги — понятно всем. Оценка по марже одного изделия
          ({ECONOMY.marginPerUnitKzt} ₸ — константа в src/lib/oee/config.ts, заменяется на прайс заказчика).
          Считает функция aggregateMoney (simulator.ts): недовыпуск × маржа, а +1 п.п. OEE — это 1 %
          теоретического максимума выпуска, тоже переведённый в маржу.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-lg border bg-muted/40 p-4">
          <div className="text-sm text-muted-foreground">Недовыпуск за {shiftCount} смен</div>
          <div className="text-2xl font-semibold tabular-nums mt-1 text-red-400">{money.shortfallUnits} шт</div>
          <div className="text-sm text-muted-foreground mt-1">
            ≈ <span className="font-medium text-foreground">{fmtKzt(money.lostMarginKzt)}</span> недополученной
            маржи
          </div>
        </div>
        <div className="rounded-lg border bg-muted/40 p-4">
          <div className="text-sm text-muted-foreground">Каждый +1 п.п. OEE за смену</div>
          <div className="text-2xl font-semibold tabular-nums mt-1 text-emerald-400">
            ≈ +{Math.round(money.unitsPerPp)} шт
          </div>
          <div className="text-sm text-muted-foreground mt-1">
            ≈ {fmtKzt(money.marginPerPpPerShift)} маржи с одной смены
          </div>
        </div>
        <div className="rounded-lg border bg-muted/40 p-4">
          <div className="text-sm text-muted-foreground">+1 п.п. OEE за месяц ({ECONOMY.shiftsPerMonth} смен)</div>
          <div className="text-2xl font-semibold tabular-nums mt-1 text-emerald-400">
            {fmtKzt(money.marginPerPpPerMonth)}
          </div>
          <div className="text-sm text-muted-foreground mt-1">
            сопоставимо с зарплатой мастера — цена одного пункта OEE в деньгах
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
