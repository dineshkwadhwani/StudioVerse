"use client";

import { useState } from "react";
import styles from "./SuperAdminPortal.module.css";
import { MAX_PROGRAM_IMPORT_ROWS } from "@/lib/programs/program-import.constants";
import {
  downloadProgramImportTemplate,
  uploadProgramImportWorkbook,
  type ProgramBulkImportResult,
} from "@/services/programs-bulk-import.service";

type ProgramBulkLoadDialogProps = {
  tenantId: string;
  tenantName: string;
  onClose: () => void;
  onImported: () => Promise<void>;
};

export default function ProgramBulkLoadDialog({
  tenantId,
  tenantName,
  onClose,
  onImported,
}: ProgramBulkLoadDialogProps) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [templateBusy, setTemplateBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ProgramBulkImportResult | null>(null);

  async function downloadTemplate(): Promise<void> {
    setTemplateBusy(true);
    setError("");
    try {
      await downloadProgramImportTemplate(tenantId);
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
    setResult(null);
    try {
      const imported = await uploadProgramImportWorkbook({ tenantId, file });
      setResult(imported);
      await onImported();
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Program import failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.modalOverlay}>
      <section
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="program-bulk-title"
      >
        <div className={styles.modalHeader}>
          <h3 id="program-bulk-title">Bulk Load Programs</h3>
          <button
            type="button"
            className={styles.modalCloseButton}
            onClick={onClose}
            disabled={busy || templateBusy}
            aria-label="Close bulk load dialog"
          >
            ×
          </button>
        </div>

        <div className={styles.modalBody}>
          <p className={styles.subtitle}>Importing into: {tenantName}</p>
          <p className={styles.subtitle}>
            Download the tenant-specific Excel template, fill the Programs sheet, and upload it here.
            Use the Example sheet as a guide; it is not imported. Each accepted program is saved as a draft
            with publishing and promotion turned off. Edit it later to add its thumbnail and publish.
          </p>
          <p className={styles.subtitle}>
            You can upload up to {MAX_PROGRAM_IMPORT_ROWS} program rows at a time.
          </p>

          <div className={styles.actions} style={{ marginBottom: 14 }}>
            <button
              type="button"
              className={styles.ghostButton}
              onClick={() => void downloadTemplate()}
              disabled={templateBusy || busy}
            >
              {templateBusy ? "Preparing template..." : "Download Excel Template"}
            </button>
          </div>

          <label className={styles.label} htmlFor="program-bulk-file">
            Completed workbook (.xlsx)
          </label>
          <input
            id="program-bulk-file"
            className={styles.input}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => {
              const nextFile = event.target.files?.[0] ?? null;
              setFile(nextFile);
              setError(
                nextFile && !nextFile.name.toLocaleLowerCase().endsWith(".xlsx")
                  ? "Choose an .xlsx workbook."
                  : "",
              );
              setResult(null);
            }}
            disabled={busy || templateBusy}
          />
          {file ? <p className={styles.subtitle}>Selected: {file.name}</p> : null}
          {error ? <p className={styles.error} role="alert">{error}</p> : null}

          {result ? (
            <div className={styles.emptyCard} role="status" aria-live="polite">
              <p>
                Created {result.createdCount} program{result.createdCount === 1 ? "" : "s"}.
                {result.skippedRows.length > 0
                  ? ` Skipped ${result.skippedRows.length} row${result.skippedRows.length === 1 ? "" : "s"}.`
                  : ""}
              </p>
              {result.skippedRows.length > 0 ? (
                <ul>
                  {result.skippedRows.map((row) => (
                    <li key={`${row.rowNumber}-${row.message}`}>
                      Row {row.rowNumber}{row.name ? ` (${row.name})` : ""}: {row.message}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.ghostButton}
            onClick={onClose}
            disabled={busy || templateBusy}
          >
            Close
          </button>
          <button
            type="button"
            className={styles.button}
            onClick={() => void uploadWorkbook()}
            disabled={!file || busy || templateBusy || Boolean(error)}
          >
            {busy ? "Uploading..." : "Upload Programs"}
          </button>
        </div>
      </section>
    </div>
  );
}
