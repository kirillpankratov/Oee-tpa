'use client';

// Вкладка «Симуляция смены»: алгоритм создаёт выдуманную смену и сразу
// выдаёт её полный разбор. Данные генерируются в памяти браузера (модуль
// shift-generator.ts, без БД и без доступа к файлам завода), а разбор делает
// тот же код, что и для реальных смен: analyzeShift (engine.ts) считает OEE,
// классификатор (classifier.ts) называет причины. Реальные смены и решения
// мастера не затрагиваются.
//
// Смена воспроизводима: один и тот же сид (seed) всегда даёт одну и ту же
// смену — демонстрацию можно повторить перед жюри или на другом компьютере.

import { useCallback, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dices, Wand2 } from 'lucide-react';
import { analyzeShift, minutesByCategory } from '@/lib/oee/engine';
import { generateSyntheticShift } from '@/lib/oee/shift-generator';
import { Dashboard } from './shift-view/dashboard';
import type { ShiftAnalysisWithCategories } from './shift-view/types';

/** Сгенерированная смена, готовая к показу */
interface GeneratedView {
  seed: number;
  scenario: string;
  analysis: ShiftAnalysisWithCategories;
}

export default function SyntheticPanel() {
  const [generated, setGenerated] = useState<GeneratedView | null>(null);
  const [seedInput, setSeedInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  /** Запуск симуляции: генератор создаёт сырые данные, движок делает разбор */
  const run = useCallback((seed: number) => {
    try {
      const g = generateSyntheticShift(seed);
      const base = analyzeShift(g.data);
      const analysis: ShiftAnalysisWithCategories = {
        ...base,
        // Минуты по категориям считаются той же функцией, что и на вкладке
        // «Разбор смены» (minutesByCategory в engine.ts)
        categoryMinutes: minutesByCategory(base.stops),
      };
      setGenerated({ seed, scenario: g.scenario, analysis });
      setError(null);
    } catch {
      setError('Не удалось сгенерировать смену — попробуйте другой сид.');
    }
  }, []);

  /** Кнопка «Сгенерировать смену»: берёт сид из поля, если он указан, иначе случайный */
  const runFromInput = useCallback(() => {
    const parsed = Number(seedInput);
    const seed = seedInput.trim() !== '' && Number.isFinite(parsed)
      ? Math.min(Math.abs(Math.trunc(parsed)), 2147483647)
      : Math.floor(Math.random() * 90000) + 1;
    setSeedInput(String(seed));
    run(seed);
  }, [seedInput, run]);

  const randomSeed = useCallback(() => {
    const seed = Math.floor(Math.random() * 90000) + 1;
    setSeedInput(String(seed));
    run(seed);
  }, [run]);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Wand2 className="h-4 w-4 text-amber-400" />
            Симуляция выдуманной смены
          </CardTitle>
          <CardDescription>
            Алгоритм создаёт смену из ничего и прогоняет её через полный разбор: те же формулы OEE и
            тот же классификатор причин, что и для реальных смен. Реальные смены при этом не
            затрагиваются.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={seedInput}
              onChange={(e) => setSeedInput(e.target.value.replace(/[^0-9]/g, '').slice(0, 9))}
              placeholder="сид — любое число"
              inputMode="numeric"
              aria-label="Сид генератора смен"
              className="h-9 w-[190px] rounded-md border border-input bg-background px-3 text-sm tabular-nums"
            />
            <Button
              onClick={runFromInput}
              className="bg-amber-500 text-zinc-950 hover:bg-amber-400"
            >
              <Wand2 className="h-4 w-4 mr-1" />
              Сгенерировать смену
            </Button>
            <Button variant="outline" onClick={randomSeed}>
              <Dices className="h-4 w-4 mr-1" />
              Случайный сид
            </Button>
          </div>

          <ul className="text-xs text-muted-foreground space-y-1">
            <li>
              • Смена создаётся в памяти браузера: CSV-файлы завода и база данных не затрагиваются,
              решение мастера хранится только для реальных смен.
            </li>
            <li>
              • Генератор складывает сырые записи в формате завода (7 таблиц кейса), а разбор делает
              тот же код: engine.ts считает OEE, classifier.ts называет причины остановок.
            </li>
            <li>
              • Один и тот же сид даёт одну и ту же смену — сценарий можно повторить перед жюри.
            </li>
            <li>
              • Совпадение вердиктов с заложенным сценарием проверяет автотест: npm run validate
              (раздел «Генератор синтетических смен»).
            </li>
          </ul>

          {error && <p className="text-sm text-red-400">{error}</p>}

          {generated && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-300">
                сид {generated.seed}
              </Badge>
              <Badge variant="outline">смена {generated.analysis.info.shiftId}</Badge>
              <Badge variant="outline">заложено: {generated.scenario}</Badge>
              <span className="text-xs text-muted-foreground">разбор ниже</span>
            </div>
          )}
        </CardContent>
      </Card>

      {generated && (
        <Dashboard
          analysis={generated.analysis}
          onReload={() => undefined}
          canConfirmStops={false}
          confirmHint="Синтетическая смена существует только в памяти браузера и не сохраняется в базу, поэтому подтверждение причин доступно на реальных сменах — вкладка «Разбор смены»."
        />
      )}
    </div>
  );
}
