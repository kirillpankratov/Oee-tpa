// Тест чанкового транспорта эмулятора: полный прогон смены S01 (×300)
const BASE = 'http://localhost:3000/api/emulator-chunk';

async function main() {
  let cursor = 0;
  let anchor = null;
  let polls = 0;
  const counts = {};
  const states = [];
  let finalOtk = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 150000) {
    const params = new URLSearchParams({ speed: '300', cursor: String(cursor) });
    if (anchor !== null) params.set('startedAt', String(anchor));
    const res = await fetch(`${BASE}?${params}`);
    if (!res.ok) { console.error('HTTP', res.status); process.exit(1); }
    const chunk = await res.json();
    if (anchor === null) anchor = chunk.startedAt;
    for (const ev of chunk.events) {
      counts[ev.type] = (counts[ev.type] || 0) + 1;
      if (ev.type === 'state') states.push(`${ev.state}(${ev.minutes}мин)`);
      if (ev.type === 'otk') finalOtk = ev;
    }
    polls += 1;
    cursor = chunk.cursor;
    if (chunk.done) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log('polls:', polls, 'cursor:', cursor);
  console.log('event types:', JSON.stringify(counts));
  console.log('states:', states.join(' -> '));
  console.log('otk:', JSON.stringify(finalOtk));
}
main();
