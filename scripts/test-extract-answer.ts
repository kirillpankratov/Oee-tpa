// Тест очистки «мыслей» в ответах модели: src/lib/oee/browser-llm.ts
// Запуск: npx tsx scripts/test-extract-answer.ts

import { extractRussianAnswer } from '../src/lib/oee/browser-llm';

const cases: Array<{ name: string; raw: string; expect: string | null }> = [
  {
    name: 'обычный русский ответ',
    raw: 'OEE — это общая эффективность оборудования: произведённых годных изделий к плану.',
    expect: 'OEE — это общая эффективность оборудования: произведённых годных изделий к плану.',
  },
  {
    name: 'закрытый блок <think> — остаётся только ответ',
    raw: '<think>The user asks about OEE. Let me explain.</think>\n\nOEE считается как доступность × производительность × качество. В кейсе S01 это 76 %.',
    expect: 'OEE считается как доступность × производительность × качество. В кейсе S01 это 76 %.',
  },
  {
    name: 'незакрытый <think> (лимит токенов ушёл на мысли) — null',
    raw: '<think>The user is asking which questions I can answer. I need to recall the guidelines provided. The user wants a response that is relevant to the application and the company operations.',
    expect: null,
  },
  {
    name: 'сырые английские размышления без тегов — null',
    raw: 'Okay, the user is asking "На какие вопросы ты можешь мне ответить?" which translates to "On which questions can you answer me?" in Russian. Let me think about how to approach this.\n\nFirst, I need to recall the guidelines provided. The user wants a response that is relevant to the application and the company operations, specifically related to the maintenance of the thermoplastic extruder (ТПА), OEE, and the application features.',
    expect: null,
  },
  {
    name: 'размышления, в которых затерялся русский ответ',
    raw: 'Okay, the user asks in Russian. Let me analyze.\nThe guidelines say to answer only about the app.\nВот что я умею: рассказать про разбор смен, OEE, причины простоя и работу мастера.',
    expect: 'Вот что я умею: рассказать про разбор смен, OEE, причины простоя и работу мастера.',
  },
  {
    name: 'русский ответ с латинскими терминами — проходит',
    raw: 'Откройте вкладку «Сводка по сменам» и посмотрите CSV-файлы в каталоге data/ — там весь OEE по сменам.',
    expect: 'Откройте вкладку «Сводка по сменам» и посмотрите CSV-файлы в каталоге data/ — там весь OEE по сменам.',
  },
];

let failed = 0;
for (const c of cases) {
  const got = extractRussianAnswer(c.raw);
  const ok = c.expect === null ? got === null : got !== null && got.trim() === c.expect.trim();
  if (!ok) {
    failed++;
    console.log(`FAIL: ${c.name}\n  ожидалось: ${JSON.stringify(c.expect)}\n  получено:  ${JSON.stringify(got)}`);
  } else {
    console.log(`ok: ${c.name}`);
  }
}
console.log(failed === 0 ? '\nВСЕ ТЕСТЫ ПРОЙДЕНЫ' : `\nПРОВАЛОВ: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
