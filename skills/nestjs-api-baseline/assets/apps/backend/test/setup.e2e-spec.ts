import { execFileSync } from 'node:child_process';
import { TestApp } from './test-app';

// setup-env.ts: SETUP_TOKEN fixo e STAFF_BOOTSTRAP_EMAILS=admin@example.com.
const TOKEN = process.env.SETUP_TOKEN!;
const ADMIN = { token: TOKEN, name: 'Primeira Admin', email: 'admin@example.com' };

/**
 * Primeiro acesso (/setup). Cada caso usa o próprio IP (x-client-ip): o POST tem throttle de
 * 5/min por IP, e o teto global do SetupService (30 a cada 15 min) cobre o arquivo inteiro.
 */
describe('primeiro acesso (/setup)', () => {
  let t: TestApp;
  let n = 0;
  const ip = () => `203.0.113.${++n}`;

  beforeAll(async () => {
    t = await TestApp.create();
  });
  beforeEach(() => t.truncateAll());
  afterAll(() => t.close());

  it('status: required true com a equipe vazia e false depois do setup', async () => {
    expect((await t.rest('GET', '/setup/status')).body).toEqual({ required: true });
    const r = await t.rest('POST', '/setup', ADMIN, { ip: ip() });
    expect(r.status).toBe(201);
    expect((await t.rest('GET', '/setup/status')).body).toEqual({ required: false });
  });

  it('cria o primeiro admin com o papel mais alto, como convite (sem googleSub), e audita', async () => {
    const from = ip();
    await t.rest('POST', '/setup', { ...ADMIN, email: '  Admin@Example.com ' }, { ip: from });
    const staff = await t.prisma.staffUser.findMany();
    expect(staff).toHaveLength(1);
    expect(staff[0]).toMatchObject({ email: 'admin@example.com', name: 'Primeira Admin', role: 'admin', googleSub: null });
    const audit = await t.prisma.staffAuditLog.findFirst({ where: { action: 'STAFF_SETUP_COMPLETED' } });
    expect(audit).toMatchObject({ staffUserId: staff[0]!.id, actorEmail: 'admin@example.com', ip: from });
    expect(JSON.stringify(audit!.metadata)).not.toContain(TOKEN);
  });

  it('token errado: 401 SETUP_TOKEN_INVALID e nada criado', async () => {
    const r = await t.rest<{ code: string }>('POST', '/setup', { ...ADMIN, token: 'errado' }, { ip: ip() });
    expect(r.status).toBe(401);
    expect(r.body.code).toBe('SETUP_TOKEN_INVALID');
    expect(await t.prisma.staffUser.count()).toBe(0);
  });

  it('e-mail fora de STAFF_BOOTSTRAP_EMAILS: 403 SETUP_EMAIL_NOT_ALLOWED', async () => {
    const r = await t.rest<{ code: string }>('POST', '/setup', { ...ADMIN, email: 'outro@example.com' }, { ip: ip() });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('SETUP_EMAIL_NOT_ALLOWED');
    expect(await t.prisma.staffUser.count()).toBe(0);
  });

  it('corpo inválido: 400 VALIDATION_FAILED com o campo', async () => {
    const r = await t.rest<{ code: string; field: string }>('POST', '/setup', { ...ADMIN, email: 'nao-e-email' }, { ip: ip() });
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ code: 'VALIDATION_FAILED', field: 'email' });
  });

  it('setup concorrente cria exatamente um admin', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => t.rest('POST', '/setup', ADMIN, { ip: ip() })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 410, 410, 410, 410]);
    expect(await t.prisma.staffUser.count()).toBe(1);
    expect(await t.prisma.staffSetup.count()).toBe(1);
  });

  it('depois do sucesso, fechado para sempre: 410 SETUP_CLOSED mesmo com o token certo', async () => {
    await t.rest('POST', '/setup', ADMIN, { ip: ip() });
    const again = await t.rest<{ code: string }>('POST', '/setup', ADMIN, { ip: ip() });
    expect(again.status).toBe(410);
    expect(again.body.code).toBe('SETUP_CLOSED');
    // Nem com a equipe apagada no banco: a marca StaffSetup segura.
    await t.prisma.staffUser.deleteMany();
    expect((await t.rest('GET', '/setup/status')).body).toEqual({ required: false });
    expect((await t.rest('POST', '/setup', ADMIN, { ip: ip() })).status).toBe(410);
  });

  it('rate limit por IP: a sexta tentativa no minuto recebe 429', async () => {
    const same = ip();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await t.rest('POST', '/setup', { ...ADMIN, token: 'errado' }, { ip: same })).status);
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('o seed de produção não cria ninguém na equipe', async () => {
    execFileSync('pnpm', ['--filter', '@repo/database', 'db:seed'], { env: process.env, stdio: 'ignore' });
    expect(await t.prisma.staffUser.count()).toBe(0);
    expect((await t.rest('GET', '/setup/status')).body).toEqual({ required: true });
  });
});
