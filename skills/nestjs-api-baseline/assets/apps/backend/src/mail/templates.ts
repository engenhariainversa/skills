/**
 * Templates como funções puras: dados entram, `{ subject, text, html }` sai. Sem framework de
 * template: cliente de e-mail renderiza melhor HTML inline, e função pura se testa sem SMTP.
 * TODO valor vindo de usuário passa por `escapeHtml` no HTML. O texto puro vai sempre junto.
 */
export type MailContent = { subject: string; text: string; html: string };

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Esqueleto comum. `paragraphs` já escapados; o link é escapado aqui. */
function layout(title: string, paragraphs: string[], footer: string, cta?: { label: string; link: string }): string {
  const body = paragraphs.map((p) => `<p style="margin:0 0 16px;line-height:1.5">${p}</p>`).join('');
  const button = cta
    ? `<p style="margin:24px 0"><a href="${escapeHtml(cta.link)}" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold">${escapeHtml(cta.label)}</a></p>
      <p style="margin:0 0 8px;font-size:12px;color:#6b7280">Se o botão não funcionar, copie este endereço no navegador:<br>${escapeHtml(cta.link)}</p>`
    : '';
  return `<!doctype html>
<html lang="pt-BR">
  <body style="margin:0;background:#f9fafb;color:#111827;font-family:Arial,Helvetica,sans-serif">
    <div style="max-width:520px;margin:0 auto;padding:32px 24px">
      <h1 style="margin:0 0 16px;font-size:22px">${escapeHtml(title)}</h1>
      ${body}
      ${button}
      <p style="margin:24px 0 0;font-size:12px;color:#9ca3af">${escapeHtml(footer)}</p>
    </div>
  </body>
</html>`;
}

export function loginCodeEmail({ code, minutes }: { code: string; minutes: number }): MailContent {
  const footer = 'Se você não pediu este código, ignore esta mensagem.';
  return {
    subject: `Seu código de acesso: ${code}`,
    text: [`Seu código de acesso é ${code}.`, `Ele vale por ${minutes} minutos.`, '', footer].join('\n'),
    html: layout(
      'Seu código de acesso',
      [`<span style="font-size:28px;letter-spacing:6px;font-weight:bold">${escapeHtml(code)}</span>`, `Ele vale por ${minutes} minutos.`],
      footer,
    ),
  };
}

/** Segundo fator depois do Google. Texto diferente do login: a pessoa sabe que já passou do Google. */
export function mfaCodeEmail({ code, minutes }: { code: string; minutes: number }): MailContent {
  const footer = 'Alguém acabou de entrar com a sua conta Google. Se não foi você, não passe este código a ninguém e troque a senha do Google.';
  return {
    subject: `Código de verificação: ${code}`,
    text: [`Seu código de verificação é ${code}.`, `Ele vale por ${minutes} minutos.`, '', footer].join('\n'),
    html: layout(
      'Confirme que é você',
      [`<span style="font-size:28px;letter-spacing:6px;font-weight:bold">${escapeHtml(code)}</span>`, `Ele vale por ${minutes} minutos.`],
      footer,
    ),
  };
}

export function passwordResetEmail({ name, link }: { name: string; link: string }): MailContent {
  const footer = 'O link vale por 1 hora e só pode ser usado uma vez. Se você não pediu, ignore: sua senha continua a mesma.';
  return {
    subject: 'Redefinir sua senha',
    text: [`Olá, ${name}!`, '', 'Abra o link abaixo para escolher uma nova senha.', link, '', footer].join('\n'),
    html: layout('Redefinir sua senha', [`Olá, ${escapeHtml(name)}!`, 'Clique no botão abaixo para escolher uma nova senha.'], footer, {
      label: 'Redefinir senha',
      link,
    }),
  };
}
