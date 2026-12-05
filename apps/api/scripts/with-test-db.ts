// Runs a command against TEST_DATABASE_URL by exposing it as DATABASE_URL (used by `db:migrate:test`).
import { spawnSync } from 'node:child_process';

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
  console.error('TEST_DATABASE_URL is not set');
  process.exit(1);
}
const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error('Usage: with-test-db.ts <command> [...args]');
  process.exit(1);
}
const result = spawnSync(command, args, {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, DATABASE_URL: testUrl },
});
process.exit(result.status ?? 1);
