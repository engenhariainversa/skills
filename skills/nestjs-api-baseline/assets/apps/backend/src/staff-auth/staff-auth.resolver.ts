import { UseGuards } from '@nestjs/common';
import { Args, Field, Int, Mutation, ObjectType, Query, Resolver } from '@nestjs/graphql';
import { Throttle } from '@nestjs/throttler';
import { THROTTLER_ANON } from '../common/app-throttler.guard';
import { StaffAuthService } from './staff-auth.service';
import { CurrentStaff, StaffGuard, type CurrentStaffUser } from './staff.guard';
import { staffPermissionsOf } from './staff-permissions';

@ObjectType()
class StaffSession {
  @Field() accessToken!: string;
  @Field() refreshToken!: string;
}

@ObjectType()
class StaffMfaChallenge {
  @Field() challengeToken!: string;
  @Field() emailHint!: string;
  @Field(() => Int) resendAvailableInSeconds!: number;
}

@ObjectType()
class StaffMe {
  @Field() id!: string;
  @Field() email!: string;
  @Field() role!: string;
  @Field(() => [String]) permissions!: string[];
}

const LOGIN_THROTTLE = { [THROTTLER_ANON]: { limit: 5, ttl: 60_000 } };

/**
 * Tudo de staff tem prefixo `staff` no schema: o app nunca chama por engano, e o teste de
 * permissões confere que toda mutation `staff*` fora do login usa `@StaffCan` ou `StaffGuard`.
 */
@Resolver()
export class StaffAuthResolver {
  constructor(private readonly auth: StaffAuthService) {}

  @Mutation(() => StaffMfaChallenge)
  @Throttle(LOGIN_THROTTLE)
  staffSignInWithGoogle(
    @Args('code') code: string,
    @Args('codeVerifier') codeVerifier: string,
    @Args('redirectUri') redirectUri: string,
    @Args('nonce') nonce: string,
  ): Promise<StaffMfaChallenge> {
    return this.auth.signInWithGoogle({ code, codeVerifier, redirectUri, nonce });
  }

  @Mutation(() => StaffMfaChallenge)
  @Throttle(LOGIN_THROTTLE)
  staffResendMfaCode(@Args('challengeToken') challengeToken: string): Promise<StaffMfaChallenge> {
    return this.auth.resendMfaCode(challengeToken);
  }

  @Mutation(() => StaffSession)
  @Throttle(LOGIN_THROTTLE)
  staffVerifyMfaCode(
    @Args('challengeToken') challengeToken: string,
    @Args('code') code: string,
    @Args('device', { type: () => String, nullable: true }) device?: string | null,
  ): Promise<StaffSession> {
    return this.auth.verifyMfaCode(challengeToken, code, device ?? null);
  }

  @Mutation(() => StaffSession)
  staffRefreshSession(@Args('refreshToken') refreshToken: string): Promise<StaffSession> {
    return this.auth.refreshSession(refreshToken);
  }

  @Mutation(() => Boolean)
  staffLogout(@Args('refreshToken') refreshToken: string): Promise<boolean> {
    return this.auth.logout(refreshToken);
  }

  @Query(() => StaffMe)
  @UseGuards(StaffGuard)
  staffMe(@CurrentStaff() staff: CurrentStaffUser): StaffMe {
    return { ...staff, permissions: staffPermissionsOf(staff.role) };
  }
}
