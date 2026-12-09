import type { Type } from '@nestjs/common';
import { AppModule } from './app.module';
import { REST_IP_THROTTLE, THROTTLER_IP_STRICT } from './common/app-throttler.guard';
import { reachableModules } from './common/module-graph';

/**
 * No HTTP o balde `ipStrict` é a política de todo controller REST. Controller novo sem
 * `@Throttle(REST_IP_THROTTLE)` nem `@SkipThrottle({ [THROTTLER_IP_STRICT]: true })` reprova aqui.
 */
describe('política de throttle HTTP', () => {
  const controllers = [...reachableModules(AppModule)].flatMap(
    (mod) => (Reflect.getMetadata('controllers', mod) as Type[] | undefined) ?? [],
  );
  const policy = REST_IP_THROTTLE[THROTTLER_IP_STRICT];

  it('encontra os controllers', () => {
    expect(controllers.length).toBeGreaterThan(0);
  });

  it.each(controllers.map((c) => [c.name, c] as const))('%s tem a política ou pula o ipStrict', (_name, controller) => {
    if (Reflect.getMetadata(`THROTTLER:SKIP${THROTTLER_IP_STRICT}`, controller) === true) return;
    expect(Reflect.getMetadata(`THROTTLER:LIMIT${THROTTLER_IP_STRICT}`, controller)).toBe(policy.limit);
    expect(Reflect.getMetadata(`THROTTLER:TTL${THROTTLER_IP_STRICT}`, controller)).toBe(policy.ttl);
  });
});
