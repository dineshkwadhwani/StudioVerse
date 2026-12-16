export function canEditCreatorRecord(
  record: { tenantId: string; createdBy: string; ownerEntityId: string | null; ownershipScope: string },
  tenantId: string,
  userId: string,
  role: string,
): boolean {
  return record.tenantId === tenantId && record.createdBy === userId &&
    record.ownerEntityId === userId && record.ownershipScope === role;
}
