import { ERROR_CODES } from './codes';
import { ERROR_HTTP_STATUS } from './http-status';

describe('ERROR_HTTP_STATUS', () => {
  it('todo código tem status de erro', () => {
    for (const code of ERROR_CODES) expect(ERROR_HTTP_STATUS[code]).toBeGreaterThanOrEqual(400);
  });

  // O proxy troca 502/504 da origem pela página dele: o problem+json nunca chega.
  it('nenhum código responde 502 ou 504', () => {
    for (const code of ERROR_CODES) expect([502, 504]).not.toContain(ERROR_HTTP_STATUS[code]);
  });
});
