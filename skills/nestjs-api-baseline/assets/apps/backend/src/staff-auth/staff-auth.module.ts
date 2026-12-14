import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MailModule } from '../mail/mail.module';
import { StaffAuthResolver } from './staff-auth.resolver';
import { StaffAuthService } from './staff-auth.service';
import { StaffGuard } from './staff.guard';

/** Importa do AuthModule só o que é neutro (RealmTokens, porta do Google). Nada de AuthService. */
@Module({
  imports: [AuthModule, MailModule],
  providers: [StaffAuthService, StaffAuthResolver, StaffGuard],
  exports: [StaffAuthService, StaffGuard],
})
export class StaffAuthModule {}
