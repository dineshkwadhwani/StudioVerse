"use client";

import { useEffect, useRef, useState } from "react";
import {
  createCohortImportTemplate,
  createCohortNotAddedWorkbook,
  MAX_COHORT_IMPORT_ROWS,
} from "@/lib/cohorts/cohort-import-workbook";
import {
  downloadCohortWorkbook,
  importCohortMembers,
  type CohortBulkImportInput,
  type CohortBulkImportResult,
} from "@/services/cohorts-bulk-import.service";
import styles from "../pages/ManageCohortsPage.module.css";

type Props = {
  input: CohortBulkImportInput;
  professionalName: string;
  onClose: () => void;
  onCreated: () => Promise<void>;
};

export default function CohortBulkCreateDialog({ input, professionalName, onClose, onCreated }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(input.name);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<CohortBulkImportResult | null>(null);

  useEffect(() => { dialog.current?.showModal(); }, []);

  function download(kind: "template" | "not-added") {
    setError("");
    try {
      const data = kind === "template"
        ? createCohortImportTemplate() : createCohortNotAddedWorkbook(result?.notAdded ?? []);
      downloadCohortWorkbook(data, kind === "template"
        ? "StudioVerse_Cohort_Template.xlsx" : "StudioVerse_Cohort_Not_Added.xlsx");
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : "Could not download the workbook.");
    }
  }

  async function upload() {
    if (!file) { setError("Choose a completed Excel workbook."); return; }
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const imported = await importCohortMembers({ ...input, name }, file);
      setResult(imported);
      if (imported.cohortCreated) {
        try { await onCreated(); }
        catch { setError("The cohort was created, but the list could not be refreshed. Reload the page."); }
      }
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Could not create the cohort.");
    } finally { setBusy(false); }
  }

  return (
    <dialog
      ref={dialog}
      className={styles.bulkDialog}
      aria-labelledby="cohort-bulk-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
    >
      <h2 id="cohort-bulk-title" className={styles.title}>Bulk Create Cohort</h2>
      <p className={styles.subtitle}>
        Create one cohort from existing users in your company scope. Download the template,
        fill its Email Address column, and upload it. No new users or invitations will be created.
        Maximum {MAX_COHORT_IMPORT_ROWS} rows.
      </p>
      <label className={styles.label} htmlFor="bulk-cohort-name">Cohort Name</label>
      <input id="bulk-cohort-name" className={styles.input} value={name}
        onChange={(event) => setName(event.target.value)} disabled={busy || result?.cohortCreated} />
      <p className={styles.helper}>Assigned professional: {professionalName || "Unassigned"}.
        {" "}Choose the professional on the main form before opening this dialog.</p>
      <div className={styles.actions}>
        <button type="button" className={styles.secondaryButton}
          onClick={() => download("template")} disabled={busy}>Download Excel Template</button>
      </div>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="cohort-bulk-file">Completed workbook (.xlsx)</label>
        <input id="cohort-bulk-file" type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          disabled={busy || result?.cohortCreated}
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            setResult(null);
            setError("");
          }} />
      </div>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {result ? (
        <div role="status" aria-live="polite">
          <p className={result.cohortCreated ? styles.success : styles.error}>{result.message}</p>
          <p>Users added: {result.addedCount}. Not added: {result.notAdded.length}.</p>
          {result.missingEmails.length ? (
            <>
              <p>The following users do not exist in the company or are not active in your scope.
                Please create users first.</p>
              <ul>{result.missingEmails.map((email) => <li key={email}>{email}</li>)}</ul>
            </>
          ) : null}
          {result.notAdded.length ? (
            <button type="button" className={styles.secondaryButton}
              onClick={() => download("not-added")}>Download Not Added List</button>
          ) : null}
        </div>
      ) : null}
      <div className={styles.actions}>
        <button type="button" className={styles.secondaryButton} onClick={onClose} disabled={busy}>Close</button>
        <button type="button" className={styles.button} onClick={() => void upload()}
          disabled={busy || !file || !name.trim() || result?.cohortCreated}>
          {busy ? "Creating..." : "Upload and Create Cohort"}
        </button>
      </div>
    </dialog>
  );
}
