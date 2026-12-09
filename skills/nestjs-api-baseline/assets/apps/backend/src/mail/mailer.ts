import { Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';

export type MailMessage = { to: string; subject: string; text: string; html?: string };

/** Porta de saída de e-mail. Devolve false quando não enviou (sem transporte ou falha). Nunca lança. */
export interface Mailer {
  send(message: MailMessage): Promise<boolean>;
}

export const MAILER = Symbol('MAILER');

/** SMTP por URL: `smtp://user:pass@host:587` (STARTTLS) ou `smtps://...:465`. Mailpit em dev: `smtp://mailpit:1025`. */
export class SmtpMailer implements Mailer {
  private readonly logger = new Logger(SmtpMailer.name);
  private readonly transport: Transporter;

  constructor(
    url: string,
    private readonly from: string,
  ) {
    this.transport = createTransport(url);
  }

  async send(message: MailMessage): Promise<boolean> {
    try {
      await this.transport.sendMail({ from: this.from, ...message });
      return true;
    } catch (err) {
      // Só a classe: erro de SMTP pode ecoar a mensagem, e a mensagem carrega token.
      this.logger.warn(`e-mail não enviado: ${err instanceof Error ? err.constructor.name : 'erro'}`);
      return false;
    }
  }
}

/**
 * Sem SMTP nada sai. Em dev a mensagem (com o link) vai para o log; em produção só um aviso,
 * porque o link carrega token. Cadastro, convite e reset seguem funcionando (CI, primeiro deploy).
 */
export class LogMailer implements Mailer {
  private readonly logger = new Logger(LogMailer.name);

  constructor(private readonly production: boolean) {}

  async send(message: MailMessage): Promise<boolean> {
    if (this.production) this.logger.warn('SMTP_URL ausente: e-mail não enviado');
    else this.logger.log(`[e-mail não enviado] para=${message.to} assunto="${message.subject}"\n${message.text}`);
    return false;
  }
}

export function mailerFromEnv(env: NodeJS.ProcessEnv = process.env): Mailer {
  if (env.SMTP_URL?.trim()) return new SmtpMailer(env.SMTP_URL.trim(), env.MAIL_FROM || '<app> <no-reply@example.com>');
  return new LogMailer(env.NODE_ENV === 'production');
}
