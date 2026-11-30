'use client';

// Панель роли «Админ»: обслуживание системы перед показом.
// Видна только админу (см. roles.ts). Кнопка сбрасывает все решения мастера
// по выбранной смене — API уже существовал (DELETE /api/shifts/[id]/decisions?all=1),
// здесь появилась кнопка для него. Режим демонстрационный, без пароля:
// настоящие права в этом прототипе не проверяются (см. roles.ts).

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { RotateCcw, FolderPlus } from 'lucide-react';

export function AdminBar({ shiftId, onReset }: { shiftId: string; onReset: () => void }) {
  const [busy, setBusy] = useState(false);

  const resetAll = async () => {
    if (!window.confirm(`Сбросить все решения мастера по смене ${shiftId}?`)) return;
    setBusy(true);
    try {
      await fetch(`/api/shifts/${shiftId}/decisions?all=1`, { method: 'DELETE' });
      onReset();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-4 rounded-lg border border-dashed border-border bg-card p-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <span className="font-medium">Режим админа:</span>
      <Button variant="outline" size="sm" onClick={resetAll} disabled={busy}>
        <RotateCcw className="h-4 w-4 mr-1" />
        {busy ? 'Сбрасываем…' : `Сбросить все решения смены ${shiftId}`}
      </Button>
      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
        <FolderPlus className="h-4 w-4" />
        Новые смены — положить 7 CSV в каталог data/, смена появится сама
      </span>
      <span className="text-xs text-muted-foreground ml-auto">
        Демо-режим без пароля: в промышленной версии нужна авторизация и проверка прав на сервере
      </span>
    </div>
  );
}
