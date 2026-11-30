#!/usr/bin/env node
// Генератор QR-кода для последнего слайда защиты:
//   npm run qr -- https://ваш-проект.vercel.app [имя-файла.png]
// Создаёт PNG 800×800 — жюри сканирует с телефона и попадает на живой прототип.

const link = process.argv[2];
if (!link || !/^https?:\/\//.test(link)) {
  console.error('Использование: npm run qr -- https://ваш-проект.vercel.app [имя-файла.png]');
  console.error('Ссылка должна начинаться с http:// или https://');
  process.exit(1);
}
const out = process.argv[3] ?? 'qr-prototype.png';

const { default: QRCode } = await import('qrcode');
await QRCode.toFile(out, link, {
  width: 800,
  margin: 2,
  color: { dark: '#18181b', light: '#ffffff' },
  errorCorrectionLevel: 'M',
});
console.log(`QR-код для ${link}`);
console.log(`Сохранён в файл: ${out} (800×800, можно сразу вставить в слайд)`);
