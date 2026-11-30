// Минимальный CSV-парсер, заточенный под формат данных кейса:
// - поддерживает BOM (в файлах кейса он есть);
// - поддерживает кавычки и запятые внутри поля ("Устранили течь, после проверки запустились.");
// - не тянет внешних зависимостей, чтобы парсер можно было читать построчно на защите.

export interface CsvTable {
  header: string[];
  rows: string[][];
}

/**
 * Разбирает текст CSV в массив строк с учётом кавычек.
 * Пустые строки пропускаются.
 */
export function parseCsv(text: string): CsvTable {
  // Убираем BOM, если файл им начинается (так делают экспорты из Excel)
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];

    if (inQuotes) {
      if (ch === '"') {
        // Удвоенные кавычки внутри поля — это экранированная кавычка
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      // игнорируем, перевод строки обрабатываем как \n
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }

  // Последняя строка без перевода строки в конце
  row.push(field);
  if (row.length > 1 || row[0] !== '') rows.push(row);

  if (rows.length === 0) return { header: [], rows: [] };
  return { header: rows[0], rows: rows.slice(1) };
}

/** Убирает кавычки-обёртку у значения, если они есть */
function unquote(value: string): string {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).replace(/""/g, '"');
  }
  return value;
}

export function readTable(text: string): Record<string, string>[] {
  const table = parseCsv(text);
  return table.rows.map((cells) => {
    const obj: Record<string, string> = {};
    table.header.forEach((key, idx) => {
      obj[key.trim()] = unquote(cells[idx] ?? '').trim();
    });
    return obj;
  });
}
