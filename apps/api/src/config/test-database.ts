/** Same server and database name, ignoring credentials and query params. */
const databaseIdentity = (url: string): string => {
  const { hostname, port, pathname } = new URL(url);
  return `${hostname}:${port || '5432'}${pathname}`;
};

/** TEST_DATABASE_URL, refusing the dev database: integration tests write rows and run migrations. */
export function resolveTestDatabaseUrl(env: Record<string, string | undefined>): string {
  const testUrl = env.TEST_DATABASE_URL;
  if (!testUrl) throw new Error('TEST_DATABASE_URL is not set (copy .env.example to .env)');
  if (env.DATABASE_URL && databaseIdentity(testUrl) === databaseIdentity(env.DATABASE_URL)) {
    throw new Error(
      'TEST_DATABASE_URL points at the same database as DATABASE_URL; use a separate test database',
    );
  }
  return testUrl;
}
