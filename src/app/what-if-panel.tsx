'use client';

// Панель «А что если…» — симулятор улучшений на экране смены.
// Ползунок по каждой категории простоя («устранить N % минут») — OEE,
// недовыпуск и деньги пересчитываются вживую. Модель восстановления минут
// и все формулы — в src/lib/oee/simulator.ts.

import { useMemo, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ArrowRight, Banknote, Gauge, SlidersHorizontal, Undo2 } from 'lucide-react';
import { CATEGORY_BAR, CATEGORY_STYLES, fmtPct } from '@/lib/oee/ui-styles';
import { fmtKzt, simulateImprovements, type SimInput } from '@/lib/oee/simulator';

export default function WhatIfPanel({ input }: { input: SimInput }) {
  const categories = useMemo(
    () => Object.entries(input.categoryMinutes).sort((a, b) => b[1] - a[1]),
    [input.categoryMinutes],
  );
  const [reductions, setReductions] = useState<Record<string, number>>({});

  // Ползунки хранят проценты 0..100, симулятору нужна доля 0..1 — переводим
  const simReductions = useMemo(
    () => Object.fromEntries(Object.entries(reductions).map(([cat, pct]) => [cat, pct / 100])),
    [reductions],
  );
  const result = useMemo(() => simulateImprovements(input, simReductions), [input, simReductions]);
  const touched = Object.values(reductions).some((v) => v > 0);

  // Симулятор имеет смысл только для полной смены с метриками
  if (input.oee == null || input.runMinutes <= 0) return null;

  const setAll = (v: number) => {
    const next: Record<string, number> = {};
    for (const [cat] of categories) next[cat] = v;
    setReductions(next);
  };

  return (
    <Card className="border-amber-500/40 bg-amber-500/10">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-amber-400" />
          А что если… — симулятор улучшений
        </CardTitle>
        <CardDescription>
          Подвиньте ползунок — «устранить половину простоев на переналадку» и подобное перестаёт быть
          догадкой: OEE, недовыпуск и деньги пересчитываются вживую, по той же методике, что и сам расчёт.
          Математика — simulateImprovements в src/lib/oee/simulator.ts: возвращённая минута выпускает
          изделия с той же средней скоростью смены, растёт только доступность.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5 lg:grid-cols-2">
        {/* Ползунки по категориям */}
        <div className="space-y-4">
          {categories.map(([cat, min]) => {
            const pct = reductions[cat] ?? 0;
            const saved = result.savedByCategory[cat] ?? 0;
            return (
              <div key={cat}>
                <div className="flex flex-wrap items-center gap-2 mb-1.5">
                  <Badge className={`border ${CATEGORY_STYLES[cat] ?? ''}`}>{cat}</Badge>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {min} мин простоя
                    {saved > 0 && ` · возвращаем ${saved} мин`}
                  </span>
                  <span className="ml-auto text-sm font-semibold tabular-nums">{pct} %</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={10}
                  value={pct}
                  onChange={(e) => setReductions((r) => ({ ...r, [cat]: Number(e.target.value) }))}
                  className="w-full accent-amber-600"
                  aria-label={`Устранить процент простоя: ${cat}`}
                />
                <div className="mt-1 h-1.5 rounded-full bg-muted overflow-hidden">
                  <div
                    className={`h-full rounded-full ${CATEGORY_BAR[cat] ?? 'bg-zinc-400'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button variant="outline" size="sm" onClick={() => setAll(50)}>
              Сценарий: убрать 50 % всех простоев
            </Button>
            {touched && (
              <Button variant="ghost" size="sm" onClick={() => setReductions({})}>
                <Undo2 className="h-4 w-4 mr-1" /> Сбросить
              </Button>
            )}
          </div>
        </div>

        {/* Живой результат */}
        <div className="rounded-lg border bg-muted/40 p-4 space-y-4">
          <div>
            <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Gauge className="h-4 w-4" /> OEE смены
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-1">
              <span className="text-2xl font-semibold tabular-nums text-muted-foreground">{fmtPct(input.oee!)}</span>
              <ArrowRight className="h-4 w-4 text-muted-foreground" />
              <span className="text-3xl font-bold tabular-nums text-emerald-400">
                {result.newOee != null ? fmtPct(result.newOee) : '—'}
              </span>
              {result.oeeDeltaPp > 0 && (
                <Badge className="bg-emerald-600 text-white border-emerald-700">
                  +{result.oeeDeltaPp.toFixed(2).replace('.', ',')} п.п.
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Возвращаем {result.savedMinutes} мин → время работы {input.runMinutes} →{' '}
              {result.newRunMinutes} мин из {input.plannedMinutes}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-md border p-3">
              <div className="text-xs text-muted-foreground">Недовыпуск</div>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="text-base tabular-nums text-muted-foreground">{input.targetGood - input.goodUnits} шт</span>
                <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
                <span
                  className={`text-lg font-semibold tabular-nums ${
                    result.newShortfall > 0 ? 'text-red-400' : 'text-emerald-400'
                  }`}
                >
                  {result.newShortfall > 0 ? `${result.newShortfall} шт` : `план +${-result.newShortfall} шт`}
                </span>
              </div>
            </div>
            <div className="rounded-md border p-3">
              <div className="text-xs text-muted-foreground">Годных изделий добавится</div>
              <div className="text-lg font-semibold tabular-nums mt-0.5">
                +{result.extraGoodUnits} шт
              </div>
            </div>
          </div>

          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 flex items-start gap-2">
            <Banknote className="h-4 w-4 mt-0.5 text-amber-400 shrink-0" />
            <p className="text-sm">
              Дополнительно <span className="font-medium">{fmtKzt(result.extraMarginKzt)}</span> маржи с одной
              смены — это те изделия, которые станок успеет доделать на возвращённых минутах.
            </p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
