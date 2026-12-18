import { Logger } from '@nestjs/common';
import { sanitizeMetadata } from '../audit/sanitize';
import type { PrismaService } from '../prisma/prisma.service';

/** Catálogo de ações da auditoria da equipe. Ação nova entra aqui, nunca string solta. */
export const STAFF_AUDIT_ACTIONS = [
  'STAFF_SETUP_COMPLETED',
  'STAFF_LOGIN',
  'STAFF_INVITED',
  'STAFF_ROLE_CHANGED',
  'STAFF_DEACTIVATED',
] as const;
export type StaffAuditAction = (typeof STAFF_AUDIT_ACTIONS)[number];

export interface StaffAuditEntry {
  action: StaffAuditAction;
  staffUserId?: string | null;
  actorEmail?: string | null;
  targetType?: string;
  targetId?: string;
  ip?: string | null;
  metadata?: Record<string, unknown>;
}

const logger = new Logger('StaffAudit');

/**
 * Grava em `StaffAuditLog` (quem, o quê, quando, IP). Metadata sempre sanitizada. Falhar aqui
 * nunca derruba a operação: loga a classe do erro e segue.
 */
export async function recordStaffAudit(prisma: PrismaService, entry: StaffAuditEntry): Promise<void> {
  try {
    await prisma.staffAuditLog.create({
      data: { ...entry, metadata: sanitizeMetadata(entry.metadata ?? {}) as object },
    });
  } catch (err) {
    logger.error(`auditoria ${entry.action} falhou: ${err instanceof Error ? err.constructor.name : 'erro'}`);
  }
}
