import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { env } from '../config/env';
import { MailModule } from '../mail/mail.module';
import { AuthResolver } from './auth.resolver';
import { AuthService } from './auth.service';
import { GoogleFakeController } from './google-fake.controller';
import { googleOidcProvider } from './google.provider';
import { OneTimeTokensService } from './one-time-tokens.service';
import { RealmTokens } from './realm';
import { RefreshTokensService } from './refresh-tokens.service';
import { SessionGuard } from './session.guard';

/**
 * Autenticação da população `app`. O JwtModule vai SEM segredo padrão: todo sign/verify passa
 * pelo `RealmTokens`, que escolhe segredo e audiência da população. Um `jwt.verify(token)` solto
 * em outro lugar falha em vez de aceitar o token de qualquer população.
 *
 * PrismaModule é @Global (único caso, junto do PubSub). Quem usa o SessionGuard importa este módulo.
 */
@Module({
  imports: [MailModule, JwtModule.register({})],
  controllers: env.AUTH_GOOGLE_FAKE ? [GoogleFakeController] : [],
  providers: [AuthService, RefreshTokensService, OneTimeTokensService, AuthResolver, SessionGuard, RealmTokens, googleOidcProvider],
  exports: [AuthService, OneTimeTokensService, SessionGuard, RealmTokens, googleOidcProvider],
})
export class AuthModule {}
