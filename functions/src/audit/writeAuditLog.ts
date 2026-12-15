import {FieldValue, Firestore} from "firebase-admin/firestore";
import * as logger from "firebase-functions/logger";

type AuditLogInput = {
  actorId: string;
  actionType: string;
  targetCollection: string;
  targetId: string;
  tenantId: string;
  metadata?: Record<string, unknown>;
};

export async function writeAuditLog(db: Firestore, entry: AuditLogInput): Promise<void> {
  try {
    await db.collection("auditLogs").add({
      actorId: entry.actorId,
      actionType: entry.actionType,
      targetCollection: entry.targetCollection,
      targetId: entry.targetId,
      tenantId: entry.tenantId,
      metadata: entry.metadata ?? {},
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (error) {
    logger.error("Failed to write audit log", error, entry);
  }
}
