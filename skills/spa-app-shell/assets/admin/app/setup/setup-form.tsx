'use client';

import { useActionState } from 'react';
import { Button } from '@repo/ui/components/button';
import { Input } from '@repo/ui/components/input';
import { Label } from '@repo/ui/components/label';
import { completeSetup, type SetupFormState } from './actions';

/** Códigos da API → texto. Código novo no catálogo entra aqui (o teste de catálogo do front exige). */
const MESSAGES: Record<string, string> = {
  SETUP_TOKEN_INVALID: 'Token inválido. Use o SETUP_TOKEN do .env do servidor ou o que a API imprimiu no log.',
  SETUP_EMAIL_NOT_ALLOWED: 'Este e-mail não está na lista de quem pode ser o primeiro admin (STAFF_BOOTSTRAP_EMAILS).',
  VALIDATION_FAILED: 'Confira o campo destacado.',
  RATE_LIMITED: 'Muitas tentativas. Espere um minuto e tente de novo.',
  SERVICE_UNAVAILABLE: 'A API não respondeu. Tente de novo em instantes.',
  UNKNOWN: 'Algo deu errado. Tente de novo.',
};

export function SetupForm() {
  const [state, action, pending] = useActionState<SetupFormState, FormData>(completeSetup, {});
  const invalid = (field: string) => (state.field === field ? true : undefined);

  return (
    <form action={action} className="grid gap-4" noValidate>
      <div className="grid gap-2">
        <Label htmlFor="token">Token de primeiro acesso</Label>
        <Input
          id="token"
          name="token"
          type="password"
          autoComplete="off"
          required
          aria-invalid={invalid('token') ?? state.error === 'SETUP_TOKEN_INVALID'}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="name">Seu nome</Label>
        <Input id="name" name="name" autoComplete="name" required defaultValue={state.values?.name} aria-invalid={invalid('name')} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="email">Seu e-mail (o da conta Google com que você vai entrar)</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={state.values?.email}
          aria-invalid={invalid('email') ?? state.error === 'SETUP_EMAIL_NOT_ALLOWED'}
        />
      </div>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {MESSAGES[state.error] ?? MESSAGES.UNKNOWN}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? 'Criando…' : 'Criar primeiro admin'}
      </Button>
    </form>
  );
}
