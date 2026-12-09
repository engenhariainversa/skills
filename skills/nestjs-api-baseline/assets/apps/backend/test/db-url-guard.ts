/** Nome do banco de uma URL Postgres (`postgresql://.../nome?opts` -> `nome`). */
export function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

/**
 * Recusa rodar e2e fora de um banco descartável: o banco de teste tem que terminar em `_test`
 * e ser diferente do de dev. Os e2e fazem TRUNCATE em tudo; apontar para o dev apaga o dev.
 */
export function assertTestDatabaseUrl(testUrl: string | undefined, devUrl: string | undefined): string {
  const refuse = (why: string): never => {
    throw new Error(`Recusando rodar e2e fora de um banco *_test: ${why}`);
  };
  if (!testUrl) return refuse('DATABASE_URL_TEST não definida');
  let name = '';
  try {
    name = databaseName(testUrl);
  } catch {
    refuse('DATABASE_URL_TEST inválida');
  }
  if (!name.endsWith('_test')) refuse(`banco "${name}" não termina com _test`);
  let devName: string | null = null;
  try {
    devName = devUrl ? databaseName(devUrl) : null;
  } catch {
    devName = null;
  }
  if (devUrl && (devUrl === testUrl || devName === name)) refuse('DATABASE_URL_TEST igual à DATABASE_URL');
  return testUrl;
}
