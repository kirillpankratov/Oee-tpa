// Разовая проверка двойного режима db.ts:
//   1) TURSO_DATABASE_URL=file:/tmp/... — эмуляция облачного Turso через адаптер libSQL;
//   2) без переменных — локальный SQLite из prisma/schema.prisma.
// Проверяем ровно те операции, что использует приложение: upsert и findMany.
import { db } from '../src/lib/db';

async function main() {
const mode = process.env.TURSO_DATABASE_URL ? 'TURSO-адаптер' : 'локальный SQLite';

const saved = await db.stopDecision.upsert({
  where: { shiftId_stateId: { shiftId: 'T-TEST', stateId: 'T-TEST-D0' } },
  create: { shiftId: 'T-TEST', stateId: 'T-TEST-D0', category: 'поломка', aiCategory: 'на уточнение', aiSource: 'rules' },
  update: { category: 'поломка' },
});
const all = await db.stopDecision.findMany({ where: { shiftId: 'T-TEST' } });
const upd = await db.stopDecision.update({ where: { shiftId_stateId: { shiftId: 'T-TEST', stateId: 'T-TEST-D0' } }, data: { category: 'инструмент' } });
await db.stopDecision.delete({ where: { shiftId_stateId: { shiftId: 'T-TEST', stateId: 'T-TEST-D0' } } });
const after = await db.stopDecision.findMany({ where: { shiftId: 'T-TEST' } });

console.log(`Режим: ${mode}`);
console.log(`upsert: shiftId=${saved.shiftId}, stateId=${saved.stateId}, category=${saved.category}`);
console.log(`update: category=${upd.category}`);
console.log(`findMany вернул: ${all.length}, после удаления: ${after.length}`);
if (!all.length || after.length) process.exit(1);
console.log('OK: адаптерный код-путь полностью рабочий');
}

main().catch((e) => { console.error(e); process.exit(1); });
