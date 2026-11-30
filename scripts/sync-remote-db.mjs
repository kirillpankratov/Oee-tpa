// Синхронизация схемы БД с облачной базой Turso.
//
// Prisma Migrate не умеет соединяться с Turso по HTTP, поэтому схему
// (у нас одна таблица StopDecision) создаём напрямую через libSQL-клиент.
//
// Когда скрипт запускается:
//   - на Vercel — автоматически перед каждой сборкой (npm-скрипт prebuild),
//     переменные TURSO_DATABASE_URL / TURSO_AUTH_TOKEN заданы в настройках проекта;
//   - локально переменных обычно нет, и скрипт просто завершается,
//     а локальная база создаётся через prisma db push (postinstall).
//
// Таблица создаётся только если её ещё нет: данные ни при каких условиях
// не удаляются.

import pkg from '@next/env';

const { loadEnvConfig } = pkg;
loadEnvConfig(process.cwd());

const url = process.env.TURSO_DATABASE_URL;
if (!url) {
  console.log('TURSO_DATABASE_URL не задан — облачная схема не нужна, пропускаем');
  process.exit(0);
}

const { createClient } = await import('@libsql/client');
const client = createClient({
  url,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

// Эталонный DDL совпадает с prisma/schema.prisma
// (проверено: npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma)
await client.executeMultiple(`
  CREATE TABLE IF NOT EXISTS "StopDecision" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "shiftId" TEXT NOT NULL,
    "stateId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "aiCategory" TEXT NOT NULL,
    "aiSource" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS "StopDecision_shiftId_stateId_key" ON "StopDecision"("shiftId", "stateId");
`);

console.log('Схема Turso готова: таблица StopDecision на месте, данные не тронуты');
