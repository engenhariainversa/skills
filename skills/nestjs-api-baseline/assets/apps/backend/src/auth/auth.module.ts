import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { env } from '../config/env';
import { MailModule } from '../mail/mail.module';
import { AuthResolver } from './auth.resolver';
import { AuthService } from './auth.service';
import { OneTimeTokensService } from './one-time-tokens.service';
import { RefreshTokensService } from './refresh-tokens.service';
import { SessionGuard } from './session.guard';

/** PrismaModule é @Global (único caso, junto do PubSub). Quem usa o SessionGuard importa este módulo. */
@Module({
  imports: [MailModule, JwtModule.register({ secret: env.JWT_SECRET })],
  providers: [AuthService, RefreshTokensService, OneTimeTokensService, AuthResolver, SessionGuard],
  exports: [AuthService, OneTimeTokensService, SessionGuard, JwtModule],
})
export class AuthModule {}
