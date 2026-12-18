import { Module } from '@nestjs/common';
import { SetupController } from './setup.controller';
import { SETUP_LIMITER, SetupService, setupLimiterFactory } from './setup.service';

/** Primeiro acesso (`/setup`). Importe no AppModule; o smoke do DI reprova se ficar órfão. */
@Module({
  controllers: [SetupController],
  providers: [SetupService, { provide: SETUP_LIMITER, useFactory: setupLimiterFactory }],
})
export class SetupModule {}
