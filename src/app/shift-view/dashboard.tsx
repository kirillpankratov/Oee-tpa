'use client';

// Компоновка вкладки «Разбор смены»: собирает блоки экрана и делает
// текстовую выгрузку разбора (кнопка «Выгрузить разбор»). Формул здесь нет:
// все числа приходят из /api/shifts/[id], а их источник пояснён в самих блоках.

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Download, TriangleAlert } from 'lucide-react';
import { fmtPct, fmtTime, theoreticalMaxUnits } from '@/lib/oee/ui-styles';
import type { SimInput } from '@/lib/oee/simulator';
import type { ShiftAnalysis } from '@/lib/oee/types';
import WhatIfPanel from '../what-if-panel';
import { CategoryMinutesBlock, MethodBlock, OeeBlock, ProductionBlock, Timeline } from './blocks';
import { StopsBlock } from './stop-card';
import type { ShiftAnalysisWithCategories } from './types';

export function Dashboard({
  analysis,
  onReload,
  canConfirmStops,
  confirmHint,
}: {
  analysis: ShiftAnalysisWithCategories;
  onReload: () => void;
  /** может ли текущая роль подтверждать причины (см. roles.ts: это умеет Мастер) */
  canConfirmStops: boolean;
  /** заменяет подсказку о ролях в карточках остановок (для синтетической смены) */
  confirmHint?: string;
}) {
  const m = analysis.metrics;

  // Выгрузка разбора смены в текстовый файл — для доклада и печати
  const exportReport = () => {
    const lines: string[] = [];
    const stopDecision = (s: ShiftAnalysis['stops'][number]) =>
      s.decidedBy === 'operator' && s.confirmedCategory
        ? `подтверждено мастером: «${s.confirmedCategory}» (система предлагала: «${s.aiCategory}»)`
        : `предложение системы: «${s.verdict.category}»`;

    lines.push(`РАЗБОР СМЕНЫ ${analysis.info.shiftId} — станок ${analysis.info.machineId}, изделие «${analysis.info.product}»`);
    lines.push(`Период: ${fmtDate(analysis.info.start)}, ${fmtTime(analysis.info.start)}–${fmtTime(analysis.info.end)}`);
    lines.push('');
    lines.push('=== OEE ===');
    if (analysis.incomplete) {
      lines.push(`Смена неполная: ${analysis.unknownMinutes} мин без сигнала станка — метрики честно не публикуются.`);
    } else {
      const mm = analysis.metrics!;
      lines.push(`OEE = ${fmtPct(mm.oee)} = Доступность ${fmtPct(mm.availability)} × Производительность ${fmtPct(mm.performance)} × Качество ${fmtPct(mm.quality)}`);
      lines.push(`Время: план ${analysis.plannedMinutes} мин, работа ${analysis.runMinutes} мин, простой ${analysis.stopMinutes} мин`);
      if (analysis.slowLostMinutes > 0) lines.push(`Потери от замедленных циклов: ${analysis.slowLostMinutes} мин`);
    }
    lines.push('');
    lines.push('=== Выпуск ===');
    const maxUnits = theoreticalMaxUnits(analysis.plannedMinutes, analysis.info.idealCycleSeconds, analysis.info.activeCavities);
    lines.push(`Сменное задание: ${analysis.info.targetGood} шт · теоретический максимум: ${maxUnits} шт`);
    lines.push(`Произведено: ${analysis.producedUnits} шт, брак ${analysis.rejectedUnits} шт, принято годных ${analysis.goodUnits} шт`);
    lines.push(`Недовыпуск: ${analysis.shortfall} шт`);
    lines.push('');
    lines.push('=== Простои по причинам ===');
    for (const [cat, min] of Object.entries(analysis.categoryMinutes).sort((a, b) => b[1] - a[1])) {
      lines.push(`  ${cat}: ${min} мин`);
    }
    lines.push('');
    lines.push('=== Остановки ===');
    if (analysis.stops.length === 0) lines.push('  Остановок в смене нет.');
    analysis.stops.forEach((s, i) => {
      lines.push(`${i + 1}) ${fmtTime(s.state.start)}–${fmtTime(s.state.end)} · ${s.minutes} мин · ${stopDecision(s)}`);
      lines.push(`   Объяснение: ${s.verdict.explanation}`);
      if (s.evidence.message) lines.push(`   Станок: «${s.evidence.message.message}»`);
      if (s.evidence.note) lines.push(`   Мастер: «${s.evidence.note.comment}»`);
    });
    lines.push('');
    lines.push('Расчёт по методике кейса: OEE = Доступность × Производительность × Качество.');
    lines.push(`Автотест: npm run validate (сверка с контрольными цифрами кейса).`);

    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `razbor-${analysis.info.shiftId}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-xl">Смена {analysis.info.shiftId}</span>
            <span className="text-base font-normal text-muted-foreground">
              станок {analysis.info.machineId} · изделие «{analysis.info.product}» ·{' '}
              {fmtDate(analysis.info.start)}, {fmtTime(analysis.info.start)}–{fmtTime(analysis.info.end)}
            </span>
            {analysis.incomplete && (
              <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-300">
                неполные данные
              </Badge>
            )}
            <Button variant="outline" size="sm" className="ml-auto" onClick={exportReport}>
              <Download className="h-4 w-4 mr-1" /> Выгрузить разбор
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Timeline analysis={analysis} />
        </CardContent>
      </Card>

      {analysis.incomplete ? (
        <Alert className="border-amber-500/40 bg-amber-500/10">
          <TriangleAlert className="h-4 w-4 text-amber-400" />
          <AlertTitle className="text-amber-300">В смене {analysis.unknownMinutes} мин без сигнала станка</AlertTitle>
          <AlertDescription className="text-amber-300">
            Период отмечен на ленте как «нет сигнала»: станок был на связи не всю смену. Эти минуты нельзя
            отнести ни к работе, ни к простою, поэтому доступность, производительность, качество и OEE
            достоверно посчитать нельзя — система честно показывает это вместо приблизительных цифр.
          </AlertDescription>
        </Alert>
      ) : (
        m && <OeeBlock analysis={analysis} />
      )}

      <ProductionBlock analysis={analysis} />
      <CategoryMinutesBlock analysis={analysis} />
      {m && <WhatIfPanel input={simInput(analysis)} />}
      <StopsBlock analysis={analysis} onReload={onReload} canConfirmStops={canConfirmStops} confirmHint={confirmHint} />
      <MethodBlock analysis={analysis} />
    </>
  );
}

/** Дата «2026-11-01T…» → «1 ноября» — по строке, без таймзоны браузера */
function fmtDate(iso: string): string {
  const m = iso.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  return `${Number(m[3])} ${months[Number(m[2]) - 1]}`;
}

/** Мостик из разбора смены в симулятор «А что если…» */
function simInput(analysis: ShiftAnalysisWithCategories): SimInput {
  return {
    plannedMinutes: analysis.plannedMinutes,
    runMinutes: analysis.runMinutes,
    producedUnits: analysis.producedUnits,
    goodUnits: analysis.goodUnits,
    targetGood: analysis.info.targetGood,
    oee: analysis.metrics ? analysis.metrics.oee : null,
    categoryMinutes: analysis.categoryMinutes,
  };
}
