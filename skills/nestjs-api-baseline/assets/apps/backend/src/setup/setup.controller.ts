import { Body, Controller, Get, Header, HttpCode, Post, Req, UseFilters } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ipTracker, REST_IP_THROTTLE, THROTTLER_ANON, type TrackableRequest } from '../common/app-throttler.guard';
import { ProblemFilter } from '../common/problem.filter';
import { parseSetupInput, SetupService } from './setup.service';

/**
 * Primeiro acesso, em REST (o admin consulta no middleware, antes de existir sessão):
 *
 *   GET  /setup/status → { required }   true só com a equipe vazia
 *   POST /setup        { token, name, email } → 201 { email }
 *                      401 SETUP_TOKEN_INVALID · 403 SETUP_EMAIL_NOT_ALLOWED · 410 SETUP_CLOSED
 *                      429 RATE_LIMITED · 400 VALIDATION_FAILED { field }
 *
 * Público de propósito (não há ninguém para autenticar); quem protege é o token.
 */
@Controller('setup')
@UseFilters(ProblemFilter)
@Throttle(REST_IP_THROTTLE)
export class SetupController {
  constructor(private readonly setup: SetupService) {}

  @Get('status')
  @Header('Cache-Control', 'no-store')
  async status(): Promise<{ required: boolean }> {
    return { required: await this.setup.isRequired() };
  }

  @Post()
  @HttpCode(201)
  @Throttle({ [THROTTLER_ANON]: { limit: 5, ttl: 60_000 } })
  create(@Body() body: unknown, @Req() req: TrackableRequest): Promise<{ email: string }> {
    // ipTracker: IP real (x-client-ip só com o segredo interno do Next), o mesmo do rate limit.
    return this.setup.complete(parseSetupInput(body), ipTracker(req));
  }
}
