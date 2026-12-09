// Config versionada do ESLint (flat). Sem ela, `expo lint` instala ESLint e eslint-config-expo
// sozinho, sem perguntar, e o pnpm-lock.yaml sai sujo no meio de outra tarefa.
// Dependências: `pnpm --filter mobile exec expo install eslint eslint-config-expo -- -D` (versões do SDK).
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'dist-web/*', 'ios/*', 'android/*', '.expo/*'],
  },
]);
