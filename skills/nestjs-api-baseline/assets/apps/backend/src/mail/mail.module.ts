import { Module } from '@nestjs/common';
import { MAILER, mailerFromEnv } from './mailer';

/**
 * `useFactory`, não classe com parâmetro default: o DI ignora defaults do construtor.
 * Nos testes: `.overrideProvider(MAILER).useValue(fakeMailer)` e leia o que foi "enviado".
 */
@Module({
  providers: [{ provide: MAILER, useFactory: () => mailerFromEnv() }],
  exports: [MAILER],
})
export class MailModule {}
