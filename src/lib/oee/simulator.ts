// Чистая математика «что будет, если потери уменьшить»:
//   1) симулятор «А что если…» для одной смены (ползунки на экране смены);
//   2) деньги: перевод недовыпуска и минут простоя в тенге маржи;
//   3) план действий «Что делать завтра утром» из Парето потерь.
//
// Модель восстановления минут: минута, возвращённая станку, выпускает
// изделия с той же средней скоростью, с которой смена работала остальное
// время (producedUnits / runMinutes), доля брака сохраняется.
// Производительность и качество при этом не меняются, растёт только
// доступность — это консервативная и прозрачная для жюри модель:
//   OEE(нов) = OEE × (работа + возвращённые минуты) / работа
//
// Клиентский модуль: без серверных зависимостей (используется и на вкладке
// «Разбор смены», и на «Сводке», и в демо-режиме).

import { ECONOMY, fmtKzt } from './config';

export interface SimInput {
  plannedMinutes: number;
  runMinutes: number;
  producedUnits: number;
  goodUnits: number;
  targetGood: number;
  /** OEE смены; null — смена неполная, симуляция выпуска невозможна */
  oee: number | null;
  /** минуты простоя по категориям причин */
  categoryMinutes: Record<string, number>;
}

export interface SimResult {
  /** возвращённые станку минуты по всем категориям */
  savedMinutes: number;
  newRunMinutes: number;
  /** новое OEE (доля 0..1); null, если исходное неизвестно */
  newOee: number | null;
  /** прирост OEE в процентных пунктах */
  oeeDeltaPp: number;
  newProducedUnits: number;
  newGoodUnits: number;
  newShortfall: number;
  extraGoodUnits: number;
  extraMarginKzt: number;
  /** по категориям: сколько минут возвращает каждый ползунок */
  savedByCategory: Record<string, number>;
}

/**
 * Симуляция улучшений одной смены.
 * @param reductions доля устранённых минут по категории, 0..1 («ползунок / 100»)
 */
export function simulateImprovements(input: SimInput, reductions: Record<string, number>): SimResult {
  const savedByCategory: Record<string, number> = {};
  let savedMinutes = 0;
  for (const [cat, min] of Object.entries(input.categoryMinutes)) {
    const fraction = Math.min(1, Math.max(0, reductions[cat] ?? 0));
    const saved = Math.round(min * fraction);
    savedByCategory[cat] = saved;
    savedMinutes += saved;
  }

  const newRunMinutes = input.runMinutes + savedMinutes;
  const canProject = input.oee != null && input.runMinutes > 0 && input.producedUnits > 0;
  const rate = canProject ? input.producedUnits / input.runMinutes : 0; // изделий в минуту
  const qualityRate = input.producedUnits > 0 ? input.goodUnits / input.producedUnits : 1;

  const newProducedUnits = canProject ? Math.round(input.producedUnits + savedMinutes * rate) : input.producedUnits;
  const newGoodUnits = canProject ? Math.round(newProducedUnits * qualityRate) : input.goodUnits;
  const newShortfall = input.targetGood - newGoodUnits;
  const extraGoodUnits = canProject ? Math.max(0, newGoodUnits - input.goodUnits) : 0;

  const newOee = canProject ? (input.oee as number) * (newRunMinutes / input.runMinutes) : null;
  const oeeDeltaPp = newOee != null ? (newOee - (input.oee as number)) * 100 : 0;

  return {
    savedMinutes,
    newRunMinutes,
    newOee,
    oeeDeltaPp,
    newProducedUnits,
    newGoodUnits,
    newShortfall,
    extraGoodUnits,
    extraMarginKzt: extraGoodUnits * ECONOMY.marginPerUnitKzt,
    savedByCategory,
  };
}

// ---------- Агрегаты по всем сменам (Сводка, план действий, демо-финал) ----------

export interface ShiftLite {
  shiftId: string;
  oee: number | null;
  plannedMinutes: number;
  runMinutes: number;
  stopMinutes: number;
  producedUnits: number;
  goodUnits: number;
  shortfall: number;
  theoreticalUnits: number;
  categoryMinutes: Record<string, number>;
}

/** Недовыпуск и упущенная маржа по полным сменам (неполные не считаем — метрик нет) */
export function aggregateMoney(shifts: ShiftLite[]) {
  const complete = shifts.filter((s) => s.oee != null);
  const shortfallUnits = complete.reduce((sum, s) => sum + Math.max(0, s.shortfall), 0);
  const lostMarginKzt = shortfallUnits * ECONOMY.marginPerUnitKzt;
  // +1 п.п. OEE = 1 % теоретического максимума выпуска смены
  const unitsPerPp = complete.length
    ? complete.reduce((sum, s) => sum + s.theoreticalUnits * 0.01, 0) / complete.length
    : 0;
  return {
    completeShifts: complete.length,
    shortfallUnits,
    lostMarginKzt,
    unitsPerPp,
    marginPerPpPerShift: unitsPerPp * ECONOMY.marginPerUnitKzt,
    marginPerPpPerMonth: unitsPerPp * ECONOMY.marginPerUnitKzt * ECONOMY.shiftsPerMonth,
  };
}

export interface ActionItem {
  category: string;
  /** суммарные минуты категории за все смены */
  minutes: number;
  /** прирост OEE, п.п. в среднем на смену (если устранить эти минуты) */
  potentialPp: number;
  /** дополнительно годных изделий за все смены */
  potentialUnits: number;
  /** упущенная маржа, которую возвращает это действие, тенге */
  potentialKzt: number;
  title: string;
  description: string;
}

const ACTION_LIBRARY: Record<string, { title: string; description: string }> = {
  'поломка': {
    title: 'Плановое ТО вместо аварийных ремонтов',
    description:
      'Ввести регламент техобслуживания по наработке часов и ежедневный осмотр узлов, которые чаще всего рвут смену. Аварийный простой всегда дороже короткого планового.',
  },
  'переналадка': {
    title: 'Внедрить SMED — быструю переналадку',
    description:
      'Подготовку формы, сырья и параметров вынести за пределы остановки: пока на станке стоит текущая форма, следующая собирается и греется на подготовительном столе. Цель — сократить время переналадки вдвое.',
  },
  'ожидание сырья': {
    title: 'Перенести точку заказа гранулята',
    description:
      'Ввести неснижаемый запас сырья на 2 часа работы станка и автоматическое уведомление кладовщику при остатке ниже точки заказа — чтобы станок не ждал доставку.',
  },
  'иное': {
    title: 'Разобрать «прочие» остановки и пополнить справочник причин',
    description:
      'Категория «иное» собирает всё, что не назвали сразу. Назначить ответственного за разбор каждой такой остановки и добавить типовые причины в справочник — так потери станут видимыми и управляемыми.',
  },
  'на уточнение': {
    title: 'Завести чек-лист причин для мастера',
    description:
      'Мастер не смог назвать причину этих остановок. Чек-лист из 8–10 типовых причин у станка (планшет или лист у пульта) — и каждая остановка получает категорию сразу, без «на уточнение».',
  },
};

/**
 * План «Что делать завтра утром»: топ категорий Парето с числами.
 * Потенциал считается по полным сменам: возвращённые минуты той же моделью,
 * что и в симуляторе смены; для неполных смен минуты учитываются, а прогноз нет.
 */
export function computeActions(shifts: ShiftLite[], top = 3): ActionItem[] {
  const byCategory = new Map<string, number>();
  for (const s of shifts) {
    for (const [cat, min] of Object.entries(s.categoryMinutes)) {
      byCategory.set(cat, (byCategory.get(cat) ?? 0) + min);
    }
  }

  const items: ActionItem[] = [];
  for (const [category, minutes] of byCategory) {
    if (minutes <= 0) continue;
    let potentialPp = 0;
    let potentialUnits = 0;
    let counted = 0;
    for (const s of shifts) {
      if (s.oee == null || s.runMinutes <= 0) continue;
      const saved = s.categoryMinutes[category] ?? 0;
      if (saved <= 0) continue;
      const newOee = s.oee * ((s.runMinutes + saved) / s.runMinutes);
      potentialPp += (newOee - s.oee) * 100;
      potentialUnits += Math.round((s.producedUnits / s.runMinutes) * saved * (s.goodUnits / s.producedUnits));
      counted += 1;
    }
    const lib = ACTION_LIBRARY[category] ?? {
      title: `Снизить потери категории «${category}»`,
      description: 'Назначить ответственного и меру снижения; категория входит в топ потерь по сменам.',
    };
    items.push({
      category,
      minutes,
      potentialPp: counted ? potentialPp / counted : 0,
      potentialUnits,
      potentialKzt: potentialUnits * ECONOMY.marginPerUnitKzt,
      title: lib.title,
      description: lib.description,
    });
  }

  return items.sort((a, b) => b.minutes - a.minutes).slice(0, top);
}

/** Человеческая строка «N мин за K смен» */
export function minutesOverShifts(minutes: number, shifts: number): string {
  return `${minutes} мин за ${shifts} ${pluralShifts(shifts)}`;
}

function pluralShifts(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'смену';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'смены';
  return 'смен';
}

export { fmtKzt };
