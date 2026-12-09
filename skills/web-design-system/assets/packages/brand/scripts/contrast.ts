// Imprime a tabela de contraste AA (Markdown) e sai com erro se algum par falhar.
// `pnpm --filter @repo/brand contrast > /tmp/contraste.md` e cole no docs/brand.md.
import { contrastMarkdown, contrastTable } from '../src/contrast';

console.log(contrastMarkdown());
const failed = contrastTable().filter((r) => !r.ok);
if (failed.length > 0) {
  console.error(`\n${failed.length} par(es) abaixo do mínimo AA.`);
  process.exit(1);
}
