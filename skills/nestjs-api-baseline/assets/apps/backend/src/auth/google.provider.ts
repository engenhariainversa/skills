import type { Provider } from '@nestjs/common';
import { env } from '../config/env';
import { FakeGoogleOidc, GOOGLE_OIDC, GoogleOidcClient, type GoogleOidc } from './google-oidc';

/**
 * Um provider para as duas populações: o mesmo client do Google, redirect URIs de todos os apps
 * web (app e staff) na lista. A separação acontece depois, em qual tabela a identidade entra.
 */
export const googleOidcProvider: Provider = {
  provide: GOOGLE_OIDC,
  useFactory: (): GoogleOidc =>
    env.AUTH_GOOGLE_FAKE
      ? new FakeGoogleOidc()
      : new GoogleOidcClient({
          // O env já exige os dois quando o fake está desligado.
          webClientId: env.GOOGLE_CLIENT_ID!,
          webClientSecret: env.GOOGLE_CLIENT_SECRET!,
          nativeClientIds: env.GOOGLE_NATIVE_CLIENT_IDS,
          allowedRedirectUris: env.GOOGLE_REDIRECT_URIS,
        }),
};
