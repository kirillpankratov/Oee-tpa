// Утилиты времени для ISO-строк из CSV-выгрузки станка.
// Вынесены из loader.ts в отдельный модуль, чтобы движок (engine.ts)
// оставался чистым и работал и на сервере, и в браузере: loader.ts
// читает файловую систему (fs), поэтому клиентский код не может его импортировать.

/** ISO-строка → секунды (Date.parse понимает таймзону в строке кейса, +05:00) */
export function toSeconds(iso: string): number {
  return Date.parse(iso) / 1000;
}

/** Длительность интервала "start"–"end" в секундах */
export function intervalSeconds(start: string, end: string): number {
  return toSeconds(end) - toSeconds(start);
}
