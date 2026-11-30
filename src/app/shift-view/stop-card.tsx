'use client';

// Журнал остановок: карточка каждой остановки с вердиктом системы,
// исходными записями станка и мастера и решением мастера.
// Сохранение/отмена решения — через POST/DELETE /api/shifts/[id]/decisions.

import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  CircleCheck,
  CircleHelp,
  FileText,
  Gauge,
  MessageSquare,
  UserCheck,
} from 'lucide-react';
import { CATEGORIES, CATEGORY_STYLES, fmtTime } from '@/lib/oee/ui-styles';
import type { StopCategory } from '@/lib/oee/types';
import type { ShiftAnalysisWithCategories } from './types';

export function StopsBlock({
  analysis,
  onReload,
  canConfirmStops,
  confirmHint,
}: {
  analysis: ShiftAnalysisWithCategories;
  onReload: () => void;
  /** подтверждение причин — возможность роли Мастер (см. roles.ts) */
  canConfirmStops: boolean;
  /** заменяет стандартную подсказку о ролях (например, для синтетической смены) */
  confirmHint?: string;
}) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Журнал остановок — почему стоял станок</CardTitle>
        <CardDescription>
          Система сопоставляет сообщение станка и заметку мастера и называет вероятную причину.
          Мастер подтверждает категорию или исправляет её — выбор сохраняется и минуты пересчитываются.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {analysis.stops.length === 0 && (
          <p className="text-sm text-muted-foreground">В этой смене остановок не зафиксировано.</p>
        )}
        {analysis.stops.map((stop) => (
          <StopCard
            key={`${stop.state.recordId}:${stop.verdict.category}`}
            stop={stop}
            onSaved={onReload}
            canConfirm={canConfirmStops}
            confirmHint={confirmHint}
          />
        ))}
      </CardContent>
    </Card>
  );
}

function StopCard({
  stop,
  onSaved,
  canConfirm,
  confirmHint,
}: {
  stop: ShiftAnalysisWithCategories['stops'][number];
  onSaved: () => void;
  /** false — роль Админ или разбор без сохранения в БД (синтетическая смена) */
  canConfirm: boolean;
  /** заменяет стандартную подсказку о ролях, когда подтверждение недоступно по другой причине */
  confirmHint?: string;
}) {
  const [category, setCategory] = useState<StopCategory>(stop.verdict.category);
  const [saving, setSaving] = useState(false);
  const shiftId = stop.state.recordId.split('-')[0];

  const save = async () => {
    setSaving(true);
    try {
      await fetch(`/api/shifts/${shiftId}/decisions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stateId: stop.state.recordId, category }),
      });
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    setSaving(true);
    try {
      await fetch(`/api/shifts/${shiftId}/decisions?stateId=${stop.state.recordId}`, { method: 'DELETE' });
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  const unchanged = category === stop.verdict.category && stop.decidedBy === 'ai';

  return (
    <div className="rounded-lg border p-4 space-y-3 bg-muted/40">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="destructive" className="font-semibold">
          {fmtTime(stop.state.start)}–{fmtTime(stop.state.end)}
        </Badge>
        <span className="font-semibold tabular-nums">{stop.minutes} мин простоя</span>
        <span className="mx-1 text-muted-foreground">·</span>
        <Badge className={`border ${CATEGORY_STYLES[stop.verdict.category] ?? ''}`}>
          {stop.verdict.category}
        </Badge>
        <span className="ml-auto text-xs text-muted-foreground inline-flex items-center gap-1">
          {stop.decidedBy === 'operator' ? (
            <><UserCheck className="h-3.5 w-3.5" /> подтвердил мастер</>
          ) : (
            <><Gauge className="h-3.5 w-3.5" /> предложено системой</>
          )}
        </span>
      </div>

      {/* Вывод системы */}
      <div className="rounded-md bg-muted/50 border p-3 text-sm flex gap-2">
        {stop.aiCategory === 'на уточнение' ? (
          <CircleHelp className="h-4 w-4 mt-0.5 shrink-0 text-violet-400" />
        ) : (
          <CircleCheck className="h-4 w-4 mt-0.5 shrink-0 text-emerald-400" />
        )}
        <div>
          <span className="font-medium">Предложение системы ({stop.source === 'llm' ? 'локальная LLM' : stop.source === 'browser-llm' ? 'нейросеть в браузере' : 'правила'}): </span>
          {stop.verdict.explanation}
          {stop.decidedBy === 'operator' && (
            <div className="mt-1 text-muted-foreground">
              Итоговая категория «{stop.verdict.category}» установлена мастером
              (предложение системы было «{stop.aiCategory}»).
            </div>
          )}
        </div>
      </div>

      {/* Исходные записи */}
      <div className="grid gap-3 sm:grid-cols-2">
        <EvidenceBlock
          icon={<MessageSquare className="h-4 w-4" />}
          title="Сообщение станка"
          body={stop.evidence.message?.message ?? '— не поступало —'}
          meta={stop.evidence.message ? fmtTime(stop.evidence.message.time) : undefined}
        />
        <EvidenceBlock
          icon={<FileText className="h-4 w-4" />}
          title="Заметка мастера"
          body={stop.evidence.note?.comment ?? '— не оставлено —'}
          meta={
            stop.evidence.note
              ? `${fmtTime(stop.evidence.note.start)}–${fmtTime(stop.evidence.note.end)}`
              : undefined
          }
        />
      </div>

      {/* Решение мастера — только для роли, которой разрешено подтверждать причины.
          Права проверяются только в UI (демо-режим): API они не защищают. */}
      {canConfirm ? (
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t">
          <span className="text-sm font-medium text-muted-foreground">Решение мастера:</span>
          <Select value={category} onValueChange={(v) => setCategory(v as StopCategory)}>
            <SelectTrigger className="w-[220px]" aria-label="Категория причины простоя">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>{c}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" onClick={save} disabled={saving || unchanged}>
            {saving ? 'Сохранение…' : 'Подтвердить'}
          </Button>
          {stop.decidedBy === 'operator' && (
            <Button size="sm" variant="ghost" onClick={reset} disabled={saving}>
              Вернуть вердикт системы
            </Button>
          )}
          {unchanged && (
            <span className="text-xs text-muted-foreground">Нажмите «Подтвердить», чтобы зафиксировать категорию</span>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground pt-1 border-t">
          {confirmHint ??
            'Подтверждение причин — за ролью «Мастер». Переключите роль в шапке, чтобы подтвердить или исправить категорию.'}
        </p>
      )}
    </div>
  );
}

function EvidenceBlock({ icon, title, body, meta }: { icon: React.ReactNode; title: string; body: string; meta?: string }) {
  return (
    <div className="rounded-md border p-3">
      <div className="flex items-center justify-between text-xs font-medium text-muted-foreground mb-1">
        <span className="inline-flex items-center gap-1.5">{icon}{title}</span>
        {meta && <span className="tabular-nums">{meta}</span>}
      </div>
      <p className="text-sm">{body}</p>
    </div>
  );
}
