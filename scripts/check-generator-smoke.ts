// Смоук-тест генератора синтетических смен (быстрая проверка руками).
// Постоянная версия проверок живёт в scripts/validate-oee.ts (раздел 4).

import { analyzeShift } from '../src/lib/oee/engine';
import { generateSyntheticShift } from '../src/lib/oee/shift-generator';

for (const seed of [7, 42, 2026, 777, 91345]) {
  const g = generateSyntheticShift(seed);
  const a = analyzeShift(g.data);
  const intendedOk = g.intended.every((i) => {
    const stop = a.stops.find((s) => s.state.recordId === i.stateId);
    return stop && stop.verdict.category === i.category;
  });
  const cyclesSum = g.data.cycles.reduce((s, c) => s + c.produced, 0);
  console.log(
    `seed ${seed}: ${g.data.info.shiftId} ${g.data.info.machineId} «${g.data.info.product}» ` +
      `| остановок ${a.stops.length} (${a.stopMinutes} мин) | A ${(a.metrics!.availability * 100).toFixed(1)}% ` +
      `P ${(a.metrics!.performance * 100).toFixed(1)}% Q ${(a.metrics!.quality * 100).toFixed(1)}% ` +
      `OEE ${(a.metrics!.oee * 100).toFixed(1)}% | выпущено ${a.producedUnits} (циклы ${cyclesSum}) ` +
      `| эпизодов замедления ${a.slowEpisodes.length} (${a.slowLostMinutes} мин) ` +
      `| сценарий совпал: ${intendedOk ? 'ДА' : 'НЕТ'} | ${g.scenario}`,
  );
  if (!intendedOk) {
    for (const i of g.intended) {
      const stop = a.stops.find((s) => s.state.recordId === i.stateId);
      console.log(`   ${i.stateId}: ждали «${i.category}», система: «${stop?.verdict.category}» — ${stop?.verdict.explanation}`);
    }
  }
}

// Детерминизм
const a = JSON.stringify(generateSyntheticShift(123).data);
const b = JSON.stringify(generateSyntheticShift(123).data);
console.log('детерминизм (seed 123 дважды):', a === b ? 'ОК' : 'ПРОВАЛ');
