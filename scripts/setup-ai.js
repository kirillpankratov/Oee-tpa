#!/usr/bin/env node
// Скрипт установки локального ИИ для зрителей и жюри: npm run setup:ai
//
// Что делает:
//   1) проверяет, установлен ли Ollama (и где его взять, если нет);
//   2) скачивает локальную модель для Ollama (одна команда, ~2,5 ГБ, один раз);
//   3) подсказывает, как запустить сервер и проверить статус в приложении.
//
// Сам по себе ничего не «ломает»: если модель уже есть — просто убедится в этом.
// Работает на Windows, macOS и Linux; нужен только Node.js, который уже стоит.

const { execSync, spawn } = require('child_process');

const MODEL = process.env.OLLAMA_MODEL || 'qwen3:4b';

function ollamaPath() {
  try {
    execSync('ollama --version', { stdio: 'ignore' });
    return 'ollama';
  } catch {
    // Windows-установщик кладёт ollama.exe в %LOCALAPPDATA%\Programs\Ollama
    if (process.platform === 'win32') {
      try {
        execSync(`"${process.env.LOCALAPPDATA}\\Programs\\Ollama\\ollama.exe" --version`, { stdio: 'ignore' });
        return `${process.env.LOCALAPPDATA}\\Programs\\Ollama\\ollama.exe`;
      } catch { /* не найден */ }
    }
    return null;
  }
}

function run(cmd, label) {
  console.log(`\n> ${label || cmd}`);
  return new Promise((resolve) => {
    const child = spawn(cmd, { shell: true, stdio: 'inherit' });
    child.on('exit', (code) => resolve(code === 0));
  });
}

async function main() {
  console.log('Подключение локального ИИ (Ollama + модель ' + MODEL + ')\n');

  let ollama = ollamaPath();
  if (!ollama) {
    console.log('Ollama не найдена. Это бесплатно и ставится за пару минут:');
    if (process.platform === 'win32') {
      console.log('  1. Скачайте установщик: https://ollama.com/download/windows');
      console.log('  2. Установите, затем запустите этот скрипт ещё раз.');
    } else if (process.platform === 'darwin') {
      console.log('  1. Скачайте: https://ollama.com/download/mac  (или: brew install ollama)');
      console.log('  2. Затем запустите этот скрипт ещё раз.');
    } else {
      console.log('  Выполните: curl -fsSL https://ollama.com/install.sh | sh');
      console.log('  Затем запустите этот скрипт ещё раз.');
    }
    process.exitCode = 1;
    return;
  }
  console.log('Ollama установлена: ' + ollama);

  const ok = await run(`${ollama} pull ${MODEL}`, `Скачиваем модель ${MODEL} (~2,5 ГБ, один раз)`);
  if (!ok) {
    console.log('\nНе удалось скачать модель. Проверьте интернет и повторите команду вручную:');
    console.log(`  ${ollama} pull ${MODEL}`);
    process.exitCode = 1;
    return;
  }

  console.log(`
Готово. Осталось запустить сервер Ollama (если он ещё не запущен):
  ${ollama} serve            # или просто откройте приложение Ollama

Затем обновите страницу приложения и нажмите «Проверить снова» —
бейдж в шапке станет зелёным: «ИИ: локальная LLM (${MODEL})».
Модель работает локально: интернет и API-ключи на защите не нужны.`);
}

main();
