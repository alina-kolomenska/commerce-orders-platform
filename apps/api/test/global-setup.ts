import { execFileSync } from 'node:child_process';
import { resolveTestDatabaseUrl } from '../src/config/test-database.js';

export default function setup(): void {
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, DATABASE_URL: resolveTestDatabaseUrl(process.env) },
    stdio: 'pipe',
  });
}
