import { Controller, Get, NotFoundException, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { escapeHtml } from '../mail/templates';
import { env } from '../config/env';
import { FakeGoogleOidc } from './google-oidc';

/**
 * Página de consentimento do Google FALSO (`AUTH_GOOGLE_FAKE=1`, dev e e2e). O app web manda a
 * pessoa para cá em vez de para o Google; aqui ela digita um e-mail e volta ao callback do app
 * com um `code` que carrega o `code_challenge` e o nonce. A troca na API confere o PKCE como o
 * Google faria, então o fluxo inteiro do app (cookie de state, verifier, callback, MFA) roda.
 *
 * Só é registrado no módulo com o fake ligado, e responde 404 se alguém ligar por engano.
 */
@Controller('auth/google/fake')
export class GoogleFakeController {
  @Get()
  consent(
    @Query('redirect_uri') redirectUri: string,
    @Query('state') state: string,
    @Query('code_challenge') codeChallenge: string,
    @Query('nonce') nonce: string,
    @Query('email') email: string | undefined,
    @Res() res: Response,
  ): void {
    if (!env.AUTH_GOOGLE_FAKE || env.NODE_ENV === 'production') throw new NotFoundException();
    if (!env.GOOGLE_REDIRECT_URIS.includes(redirectUri)) throw new NotFoundException();

    if (!email) {
      const hidden = { redirect_uri: redirectUri, state, code_challenge: codeChallenge, nonce };
      const inputs = Object.entries(hidden)
        .map(([k, v]) => `<input type="hidden" name="${k}" value="${escapeHtml(v ?? '')}">`)
        .join('');
      res.type('html').send(
        `<!doctype html><meta charset="utf-8"><title>Google (falso)</title>` +
          `<form method="get" style="font:16px system-ui;max-width:320px;margin:15vh auto;display:grid;gap:8px">` +
          `<strong>Google falso (dev)</strong>${inputs}` +
          `<input name="email" type="email" required placeholder="e-mail" autofocus>` +
          `<button>Continuar</button></form>`,
      );
      return;
    }
    // O app manda o nonce já em hash ao "Google"; o fake grava como veio (o real ecoa igual).
    const code = Buffer.from(
      JSON.stringify({ sub: `fake-${email.toLowerCase()}`, email: email.toLowerCase(), email_verified: true, nonce, codeChallenge }),
    ).toString('base64url');
    const url = new URL(redirectUri);
    url.searchParams.set('code', code);
    url.searchParams.set('state', state);
    res.redirect(302, url.toString());
  }
}
