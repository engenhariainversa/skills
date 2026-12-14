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
  /** Só depois de um MFA com "confiar neste aparelho". O cliente guarda e manda no próximo login. */
  @Field(() => String, { nullable: true }) trustedDeviceToken?: string | null;
}

@ObjectType()
class MfaChallengeOut {
  @Field() challengeToken!: string;
  @Field() emailHint!: string;
  @Field(() => Int) resendAvailableInSeconds!: number;
}

/** Ou a sessão, ou o desafio do segundo fator. Nunca os dois. */
@ObjectType()
class LoginResultOut {
  @Field(() => AuthSession, { nullable: true }) session!: AuthSession | null;
  @Field(() => MfaChallengeOut, { nullable: true }) mfa!: MfaChallengeOut | null;
}

/** Login apertado: 5/min por IP no balde anônimo. Mutations abertas (sem @Can), listadas no OPEN do permissions.spec. */
const LOGIN_THROTTLE = { [THROTTLER_ANON]: { limit: 5, ttl: 60_000 } };

const nullableString = { type: () => String, nullable: true } as const;

@Resolver()
export class AuthResolver {
  constructor(private readonly auth: AuthService) {}

  // Google (web): o Next recebeu o code no callback dele e repassa com o verifier e o nonce do cookie.
  @Mutation(() => LoginResultOut)
  @Throttle(LOGIN_THROTTLE)
  signInWithGoogle(
    @Args('code') code: string,
    @Args('codeVerifier') codeVerifier: string,
    @Args('redirectUri') redirectUri: string,
    @Args('nonce') nonce: string,
    @Args('deviceToken', nullableString) deviceToken?: string | null,
    @Args('device', nullableString) device?: string | null,
  ): Promise<LoginResultOut> {
    return this.auth.signInWithGoogle({ code, codeVerifier, redirectUri, nonce }, { device: device ?? null, deviceToken: deviceToken ?? null });
  }

  // Google (mobile nativo): id_token do SDK.
  @Mutation(() => LoginResultOut)
  @Throttle(LOGIN_THROTTLE)
  signInWithGoogleIdToken(
    @Args('idToken') idToken: string,
    @Args('nonce', nullableString) nonce?: string | null,
    @Args('deviceToken', nullableString) deviceToken?: string | null,
    @Args('device', nullableString) device?: string | null,
  ): Promise<LoginResultOut> {
    return this.auth.signInWithGoogleIdToken(idToken, nonce ?? null, { device: device ?? null, deviceToken: deviceToken ?? null });
  }

  @Mutation(() => AuthSession)
  @Throttle(LOGIN_THROTTLE)
  verifyMfaCode(
    @Args('challengeToken') challengeToken: string,
    @Args('code') code: string,
    @Args('trustDevice', { type: () => Boolean, defaultValue: false }) trustDevice: boolean,
    @Args('device', nullableString) device?: string | null,
  ): Promise<AuthSession> {
    return this.auth.verifyMfaCode(challengeToken, code, trustDevice, device ?? null);
  }

  @Mutation(() => MfaChallengeOut)
  @Throttle(LOGIN_THROTTLE)
  resendMfaCode(@Args('challengeToken') challengeToken: string): Promise<MfaChallengeOut> {
    return this.auth.resendMfaCode(challengeToken);
  }

  // Entrar com e-mail (sem Google). Desligado com APP_EMAIL_LOGIN=false.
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
    @Args('device', nullableString) device?: string | null,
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
