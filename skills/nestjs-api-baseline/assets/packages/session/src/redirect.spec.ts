import { safeNext } from './redirect';

describe('safeNext', () => {
  it.each([
    ['/painel', '/painel'],
    ['/painel?aba=2#x', '/painel?aba=2#x'],
  ])('aceita %s', (input, expected) => {
    expect(safeNext(input, '/')).toBe(expected);
  });

  it.each(['https://evil.com', '//evil.com', '/\\evil.com', '/.//evil.com', 'javascript:alert(1)', '', null])('recusa %s', (input) => {
    expect(safeNext(input, '/inicio')).toBe('/inicio');
  });
});
