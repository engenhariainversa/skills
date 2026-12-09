import type { Type } from '@nestjs/common';

/**
 * Todo módulo alcançável a partir de `root` por `@Module({ imports })`, root incluído.
 * Módulos dinâmicos (`forRoot`) e forwardRef ficam de fora: features moram em módulos simples.
 * Base dos testes que exigem algo de todo controller ou resolver.
 */
export function reachableModules(root: Type): Set<Type> {
  const seen = new Set<Type>();
  const visit = (mod: Type) => {
    if (seen.has(mod)) return;
    seen.add(mod);
    const imports = (Reflect.getMetadata('imports', mod) as unknown[] | undefined) ?? [];
    for (const imported of imports) if (typeof imported === 'function') visit(imported as Type);
  };
  visit(root);
  return seen;
}
