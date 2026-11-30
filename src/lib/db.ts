import { PrismaClient } from '@prisma/client'
import { PrismaLibSQL } from '@prisma/adapter-libsql'

// Два режима работы с одной и той же схемой:
//
// 1) Локально — SQLite-файл db/custom.db (путь берётся из prisma/schema.prisma).
//    Ничего настраивать не нужно: npm install сам создаст базу через postinstall.
//
// 2) На Vercel — облачная база Turso. Это тот же SQLite (диалект libSQL),
//    но доступ по HTTP, потому что Vercel — serverless: у функций нет
//    постоянного диска, и локальный файл там жить не может.
//    Режим включается автоматически, если задана переменная окружения
//    TURSO_DATABASE_URL (адрес базы) и TURSO_AUTH_TOKEN (токен доступа).
//
// Диалект и запросы в обоих режимах одинаковые, поэтому вся остальная логика
// не знает, с какой базой работает.

declare global {
  // var здесь обязателен: augment глобального this в TS работает только с var
  var prisma: PrismaClient | undefined
}

/** Ссылка на глобальный кэш клиента (см. declare global выше) */
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

/** SQL-запросы в лог — только в dev: в production лишний вывод не нужен */
function clientLog() {
  return process.env.NODE_ENV === 'production' ? ([] as []) : (['query'] as ['query'])
}

function createDb(): PrismaClient {
  const tursoUrl = process.env.TURSO_DATABASE_URL

  if (tursoUrl) {
    // Облачный режим: адаптер libSQL (упрощённый API Prisma 6.6+) сам создаёт
    // соединение с Turso по адресу и токену
    const adapter = new PrismaLibSQL({
      url: tursoUrl,
      authToken: process.env.TURSO_AUTH_TOKEN,
    })
    return new PrismaClient({ adapter, log: clientLog() })
  }

  // Локальный режим: обычный клиент поверх SQLite-файла из схемы
  return new PrismaClient({ log: clientLog() })
}

export const db = globalForPrisma.prisma ?? createDb()

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
