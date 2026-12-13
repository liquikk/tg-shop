// Режим разработки: сервер (перезапускается при изменениях) + Vite с горячей перезагрузкой.
// По умолчанию в демо-режиме; для своего магазина: DEMO=0 npm run dev
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env, DEMO: process.env.DEMO ?? '1' };
const win = process.platform === 'win32';

const procs = [
  spawn(process.execPath, ['--watch', '--disable-warning=ExperimentalWarning', 'server/src/index.ts'], { cwd: root, stdio: 'inherit', env }),
  spawn(win ? 'npx.cmd' : 'npx', ['vite'], { cwd: path.join(root, 'web'), stdio: 'inherit', env, shell: win }),
];

console.log('\nОткройте http://localhost:5173\n');
const stop = () => {
  for (const p of procs) p.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const p of procs) p.on('exit', (code) => code && stop());
