import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const corsOrigins = process.env.CORS_ORIGINS?.split(',').map((o) => o.trim()).filter(Boolean);
  app.enableCors({ origin: corsOrigins?.length ? corsOrigins : true, credentials: true });

  // Healthcheck do compose e do deploy (`node -e fetch(.../health)`): responde sem auth e sem banco.
  const http = app.getHttpAdapter();
  http.get('/health', (_req: unknown, res: unknown) => http.reply(res, { ok: true }, 200));

  const port = Number(process.env.PORT) || 4050;
  await app.listen(port);
  console.log(`GraphQL em http://localhost:${port}/graphql (HTTP e WebSocket no mesmo path)`);
}
void bootstrap();
