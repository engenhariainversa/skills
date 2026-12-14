import { JwtService } from '@nestjs/jwt';
import { RealmTokens } from './realm';

// env.ts lê no import: os segredos dos testes vêm do test/setup-env.ts (JWT_SECRET e STAFF_JWT_SECRET).
const user = { id: 'u1', email: 'a@example.com' };

describe('RealmTokens: app e staff nunca abrem a porta um do outro', () => {
  const tokens = new RealmTokens(new JwtService({}));

  it('token do app vale no app', async () => {
    const t = await tokens.sign('app', 'session', user);
    await expect(tokens.verify('app', 'session', t)).resolves.toMatchObject({ sub: 'u1', aud: 'app' });
  });

  it('token do app é recusado no staff (segredo e audiência diferentes)', async () => {
    const t = await tokens.sign('app', 'session', user);
    await expect(tokens.verify('staff', 'session', t)).rejects.toMatchObject({ message: 'UNAUTHENTICATED' });
  });

  it('token de staff é recusado no app', async () => {
    const t = await tokens.sign('staff', 'session', user);
    await expect(tokens.verify('app', 'session', t)).rejects.toMatchObject({ message: 'UNAUTHENTICATED' });
  });

  it('ticket de tempo real não abre a sessão, nem na mesma população', async () => {
    const t = await tokens.sign('app', 'realtime', user, 60);
    await expect(tokens.verify('app', 'session', t)).rejects.toMatchObject({ message: 'UNAUTHENTICATED' });
  });

  it('JWT assinado com o segredo do app mas aud de staff continua recusado no staff', async () => {
    const forged = await new JwtService({}).signAsync(
      { sub: 'u1', email: 'a@example.com', kind: 'session' },
      { secret: process.env.JWT_SECRET!, audience: 'staff', expiresIn: 60 },
    );
    await expect(tokens.verify('staff', 'session', forged)).rejects.toMatchObject({ message: 'UNAUTHENTICATED' });
  });
});
