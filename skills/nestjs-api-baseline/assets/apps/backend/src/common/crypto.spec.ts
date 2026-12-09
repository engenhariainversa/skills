import { randomBytes } from 'node:crypto';
import { decryptSecret, encryptSecret, parseEnvelope, parseKeyRing, resealSecret } from './crypto';

const k = () => randomBytes(32).toString('base64');

describe('crypto', () => {
  const v1 = k();
  const ring1 = parseKeyRing(`1=${v1}`);
  const ring2 = parseKeyRing(`1=${v1},2=${k()}`);

  it('ida e volta com AAD', () => {
    const blob = encryptSecret('segredo', ring1, 'row-1');
    expect(decryptSecret(blob, ring1, 'row-1')).toBe('segredo');
  });

  it('blob de uma linha não abre em outra', () => {
    const blob = encryptSecret('segredo', ring1, 'row-1');
    expect(() => decryptSecret(blob, ring1, 'row-2')).toThrow('não foi possível decifrar');
  });

  it('rotação: recifra na versão nova e é idempotente', () => {
    const old = encryptSecret('segredo', ring1, 'row-1');
    const resealed = resealSecret(old, ring2, 'row-1')!;
    expect(parseEnvelope(resealed).version).toBe(2);
    expect(decryptSecret(resealed, ring2, 'row-1')).toBe('segredo');
    expect(resealSecret(resealed, ring2, 'row-1')).toBeNull();
  });

  it('recusa chave de tamanho errado', () => {
    expect(() => parseKeyRing(`1=${randomBytes(16).toString('base64')}`)).toThrow('32 bytes');
  });
});
