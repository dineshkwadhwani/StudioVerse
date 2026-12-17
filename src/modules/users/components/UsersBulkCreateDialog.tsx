"use client";

import { useState } from "react";
import styles from "./UsersBulkCreateDialog.module.css";
import {
  downloadManagedUserImportTemplate,
  uploadManagedUserImportWorkbook,
  type ManagedUserImportResult,
} from "@/services/manage-users-bulk-import.service";
import { MAX_MANAGED_USER_IMPORT_ROWS } from "@/lib/users/user-bulk-workbook";

type UsersBulkCreateDialogProps = {
  tenantId: string;
  targetUserType: "professional" | "individual";
  userTypeLabel: string;
  coachLabel?: string;
  coachName?: string;
  coachProfessionalId?: string;
  onClose: () => void;
  onImported: () => Promise<void>;
};

export default function UsersBulkCreateDialog({
  tenantId,
  targetUserType,
  userTypeLabel,
  coachLabel,
  coachName,
  coachProfessionalId,
  onClose,
  onImported,
}: UsersBulkCreateDialogProps) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [templateBusy, setTemplateBusy] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [result, setResult] = useState<ManagedUserImportResult | null>(null);

  async function downloadTemplate(): Promise<void> {
    setTemplateBusy(true);
    setError("");
    try {
      await downloadManagedUserImportTemplate(tenantId);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : "Failed to download the template.");
    } finally {
      setTemplateBusy(false);
    }
  }

  async function uploadWorkbook(): Promise<void> {
    if (!file) {
      setError("Choose an .xlsx workbook.");
      return;
    }

    setBusy(true);
    setError("");
    setWarning("");
    setResult(null);
    try {
      const imported = await uploadManagedUserImportWorkbook({
        tenantId,
        targetUserType,
        coachProfessionalId,
        file,
      });
      setResult(imported);
      try {
        await onImported();
      } catch {
        setWarning("Users were processed, but the list could not be refreshed.");
      }
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Bulk user upload failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.overlay}>
      <section
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="users-bulk-title"
      >
        <div className={styles.header}>
          <h2 id="users-bulk-title">Bulk Create Users</h2>
          <button
            type="button"
            className={styles.closeButton}
            onClick={onClose}
            disabled={busy || templateBusy}
            aria-label="Close bulk create dialog"
          >
            ×
          </button>
        </div>

        <div className={styles.body}>
          <p>
            Download the Excel template, fill in the Users sheet, then upload it here.
            Each row will be created as {userTypeLabel}.
            {coachLabel
              ? ` The ${coachLabel} assignment will be ${coachName || "unassigned"} for every row.`
              : ""}
          </p>
          <p>
            First name, last name, email, and phone are required. Existing accounts and duplicate rows are skipped.
            Upload up to {MAX_MANAGED_USER_IMPORT_ROWS} users at a time.
          </p>

          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() => void downloadTemplate()}
            disabled={templateBusy || busy}
          >
            {templateBusy ? "Preparing template..." : "Download Excel Template"}
          </button>

          <label className={styles.label} htmlFor="users-bulk-file">Completed workbook (.xlsx)</label>
          <input
            id="users-bulk-file"
            className={styles.fileInput}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => {
              const nextFile = event.target.files?.[0] ?? null;
              setFile(nextFile);
              setResult(null);
              setWarning("");
              setError(
                nextFile && !nextFile.name.toLocaleLowerCase().endsWith(".xlsx")
                  ? "Choose an .xlsx workbook."
                  : "",
              );
            }}
            disabled={busy || templateBusy}
          />
          {file ? <p className={styles.fileName}>Selected: {file.name}</p> : null}

          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          {warning ? <p className={styles.warning} role="status">{warning}</p> : null}
          {result ? (
            <div className={styles.result} role="status" aria-live="polite">
              <p>
                Created {result.createdCount} user{result.createdCount === 1 ? "" : "s"}.
                {result.skippedRows.length
                  ? ` Skipped ${result.skippedRows.length} row${result.skippedRows.length === 1 ? "" : "s"}.`
                  : ""}
              </p>
              {result.skippedRows.length ? (
                <ul>
                  {result.skippedRows.slice(0, 10).map((row) => (
                    <li key={`${row.rowNumber}-${row.message}`}>
                      Row {row.rowNumber}{row.name ? ` (${row.name})` : ""}: {row.message}
                    </li>
                  ))}
                  {result.skippedRows.length > 10 ? (
                    <li>And {result.skippedRows.length - 10} more skipped rows.</li>
                  ) : null}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={onClose}
            disabled={busy || templateBusy}
          >
            Close
          </button>
          <button
            type="button"
            className={styles.primaryButton}
            onClick={() => void uploadWorkbook()}
            disabled={!file || busy || templateBusy || Boolean(error)}
          >
            {busy ? "Uploading..." : "Upload Users"}
          </button>
        </div>
      </section>
    </div>
  );
}
