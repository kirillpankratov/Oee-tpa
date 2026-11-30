'use client';

// Блок «Что делать завтра утром»: система превращает топ Парето потерь
// в три конкретных действия с числами (минуты, прирост OEE в п.п., деньги).
// Используется на вкладке «Сводка» и в финале «Демо за 60 секунд».

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ClipboardList, TrendingUp } from 'lucide-react';
import { CATEGORY_STYLES } from '@/lib/oee/ui-styles';
import { fmtKzt, minutesOverShifts, type ActionItem, type ShiftLite } from '@/lib/oee/simulator';

export function ActionPlanCard({
  actions,
  shiftCount,
  compact = false,
}: {
  actions: ActionItem[];
  shiftCount: number;
  compact?: boolean;
}) {
  if (actions.length === 0) {
    return (
      <Card>
        <CardContent className="pt-6 text-sm text-muted-foreground">
          Потерь для плана действий нет — все смены отработали без простоев.
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-emerald-500/40 bg-emerald-500/10">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <ClipboardList className="h-4 w-4 text-emerald-400" />
          Что делать завтра утром
        </CardTitle>
        <CardDescription>
          Система берёт топ Парето потерь за {shiftCount} {shiftCount === 1 ? 'смену' : 'смены'} и превращает в
          план: мера + ожидаемый эффект в пунктах OEE и в деньгах. Потенциал считает computeActions
          (simulator.ts) той же моделью восстановления минут, что и в «А что если…»;
          тенге — по марже из config.ts. Меры — библиотека типовых действий (ACTION_LIBRARY),
          подобранная по категориям причин.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {actions.map((a, i) => (
          <div key={a.category} className="rounded-lg border bg-muted/40 p-4 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 text-xs font-bold text-white">
                {i + 1}
              </span>
              <Badge className={`border ${CATEGORY_STYLES[a.category] ?? ''}`}>{a.category}</Badge>
              <span className="text-sm text-muted-foreground tabular-nums">
                {minutesOverShifts(a.minutes, shiftCount)} потерь
              </span>
            </div>
            <div className="font-medium">{a.title}</div>
            {!compact && <p className="text-sm text-muted-foreground">{a.description}</p>}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <span className="inline-flex items-center gap-1 font-medium text-emerald-400">
                <TrendingUp className="h-4 w-4" />
                потенциал до +{a.potentialPp.toFixed(1).replace('.', ',')} п.п. OEE
              </span>
              <span className="text-muted-foreground tabular-nums">
                ≈ +{a.potentialUnits} изделий · {fmtKzt(a.potentialKzt)} маржи
              </span>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
