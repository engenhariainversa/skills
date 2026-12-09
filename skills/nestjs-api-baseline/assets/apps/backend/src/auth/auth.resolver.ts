import { Args, Field, Int, Mutation, ObjectType, Resolver } from '@nestjs/graphql';
import { Throttle } from '@nestjs/throttler';
import { THROTTLER_ANON } from '../common/app-throttler.guard';
import { AuthService } from './auth.service';

@ObjectType()
class LoginCodeSent {
  @Field(() => Int) resendAvailableInSeconds!: number;
}

@ObjectType()
class AuthSession {
  @Field() accessToken!: string;
  @Field() refreshToken!: string;
}

/** Login apertado: 5/min por IP no balde anônimo. Mutations abertas (sem @Can), listadas no OPEN do permissions.spec. */
const LOGIN_THROTTLE = { [THROTTLER_ANON]: { limit: 5, ttl: 60_000 } };

@Resolver()
export class AuthResolver {
  constructor(private readonly auth: AuthService) {}

  @Mutation(() => LoginCodeSent)
  @Throttle(LOGIN_THROTTLE)
  requestLoginCode(@Args('email') email: string): Promise<LoginCodeSent> {
    return this.auth.requestLoginCode(email);
  }

  @Mutation(() => AuthSession)
  @Throttle(LOGIN_THROTTLE)
  verifyLoginCode(
    @Args('email') email: string,
    @Args('code') code: string,
    @Args('device', { type: () => String, nullable: true }) device?: string | null,
  ): Promise<AuthSession> {
    return this.auth.verifyLoginCode(email, code, device ?? null);
  }

  @Mutation(() => AuthSession)
  refreshSession(@Args('refreshToken') refreshToken: string): Promise<AuthSession> {
    return this.auth.refreshSession(refreshToken);
  }

  @Mutation(() => Boolean)
  logout(@Args('refreshToken') refreshToken: string): Promise<boolean> {
    return this.auth.logout(refreshToken);
  }
}
