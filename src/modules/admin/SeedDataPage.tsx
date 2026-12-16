"use client";


import { useEffect, useState } from "react";
import { collection, getDocs, query, where } from "@/lib/db/firestore";
import styles from "./SuperAdminPortal.module.css";
import { db } from "@/services/firebase";
import { listCategoriesNested } from "@/services/categories.service";
import {
  checkTaxonomyReset,
  downloadTaxonomyTemplate,
  uploadTaxonomyWorkbook,
  type TaxonomyImportMode,
} from "@/services/taxonomy-import.service";
import { listCompetencies, seedCompetencies } from "@/services/competencies.service";
import { seedLanguages, listLanguages } from "@/services/languages.service";
import {
  seedCreditPackages,
  seedListingPackages,
  seedPromotionPackages,
  seedBotPackages,
  seedLeadPackages,
  getEarningPackages,
} from "@/services/earningPackages.service";
import { SEED_SCRIPTS, SeedScriptConfig } from "@/config/seeds.config";

type TenantOption = {
  id: string;
  name: string;
};

type SeedState = {
  checking: boolean;
  busy: boolean;
  seeded: boolean;
  message: string;
  error: string;
};

const INITIAL: SeedState = {
  checking: true,
  busy: false,
  seeded: false,
  message: "Checking existing data...",
  error: "",
};

const DEFAULT_LANGUAGE_COUNT = 30;
const DEFAULT_TENANT_ID = "all";

type TaxonomyDialogMode = TaxonomyImportMode | null;

export default function SeedDataPage() {
  const [tenantId, setTenantId] = useState<string>(DEFAULT_TENANT_ID);
  const [seedStates, setSeedStates] = useState<Record<string, SeedState>>({});
  const [availableTenants, setAvailableTenants] = useState<TenantOption[]>([]);
  const [loadingTenants, setLoadingTenants] = useState(true);
  const [taxonomyDialogMode, setTaxonomyDialogMode] = useState<TaxonomyDialogMode>(null);
  const [taxonomyFile, setTaxonomyFile] = useState<File | null>(null);
  const [taxonomyDialogBusy, setTaxonomyDialogBusy] = useState(false);
  const [taxonomyDialogError, setTaxonomyDialogError] = useState("");
  const [taxonomyResetBlocked, setTaxonomyResetBlocked] = useState(false);
  const [taxonomyResetConfirmationOpen, setTaxonomyResetConfirmationOpen] = useState(false);
  const [taxonomyTemplateBusy, setTaxonomyTemplateBusy] = useState(false);

  useEffect(() => {
    void fetchAvailableTenants();
  }, []);

  useEffect(() => {
    void hydrateSeedStatus(tenantId);
  }, [tenantId]);

  async function fetchAvailableTenants() {
    try {
      const q = query(collection(db, "tenants"), where("status", "==", "active"));
      const snapshot = await getDocs(q);
      const tenants: TenantOption[] = snapshot.docs.map((doc) => ({
        id: doc.id,
        name: (doc.data() as Record<string, unknown>).tenantName as string || doc.id,
      }));
      setAvailableTenants(tenants);
    } catch (err) {
      console.error("Failed to fetch tenants:", err);
    } finally {
      setLoadingTenants(false);
    }
  }


  async function hydrateSeedStatus(selectedTenant: string) {
    const newStates: Record<string, SeedState> = {};
    await Promise.all(SEED_SCRIPTS.map(async (script) => {
      newStates[script.id] = { ...INITIAL };
      try {
        if (script.id === "languages") {
          const languageRows = await listLanguages();
          const seeded = languageRows.length >= DEFAULT_LANGUAGE_COUNT;
          newStates[script.id] = {
            checking: false,
            busy: false,
            seeded,
            message: seeded
              ? `Already seeded. Found ${languageRows.length} languages.`
              : `Not seeded yet. Found ${languageRows.length} language records.`,
            error: "",
          };
        } else if (script.id === "taxonomy") {
          const taxonomyData = selectedTenant === "all"
            ? []
            : (await listCategoriesNested()).filter((category) => category.tenantId === selectedTenant);
          const subCategoryCount = taxonomyData.reduce(
            (total, category) => total + category.subCategories.length,
            0,
          );
          const topicCount = taxonomyData.reduce(
            (total, category) =>
              total +
              category.subCategories.reduce((subTotal, subCategory) => subTotal + subCategory.topics.length, 0),
            0,
          );
          const seeded = taxonomyData.length > 0;
          newStates[script.id] = {
            checking: false,
            busy: false,
            seeded,
            message: seeded
              ? `Already seeded. Found ${taxonomyData.length} categories, ${subCategoryCount} sub-categories, and ${topicCount} topics for this tenant.`
              : selectedTenant === "all"
                ? "Select one tenant to check taxonomy status."
                : "Not seeded yet.",
            error: "",
          };
        } else if (script.id === "competencies") {
          const competencyRows = await listCompetencies(selectedTenant);
          const seeded = competencyRows.length >= 5;
          newStates[script.id] = {
            checking: false,
            busy: false,
            seeded,
            message: seeded
              ? `Already seeded. Found ${competencyRows.length} competency documents.`
              : `Not seeded yet. Found ${competencyRows.length} competency documents.`,
            error: "",
          };
        } else if (script.id === "earningPackages") {
          const earningData = await getEarningPackages(selectedTenant).catch(() => null);
          const seeded = (earningData && earningData.creditPackages && earningData.creditPackages.length > 0) ?? false;
          const creditCount = earningData?.creditPackages?.length ?? 0;
          newStates[script.id] = {
            checking: false,
            busy: false,
            seeded,
            message: seeded
              ? `Already seeded. Found ${creditCount} credit packages in earning packages doc.`
              : "Not seeded yet.",
            error: "",
          };
        } else if (script.id === "promotionPackages") {
          const earningData = await getEarningPackages(selectedTenant).catch(() => null);
          const seeded = (earningData && earningData.promotionPackages && earningData.promotionPackages.length > 0) ?? false;
          const promoCount = earningData?.promotionPackages?.length ?? 0;
          newStates[script.id] = {
            checking: false,
            busy: false,
            seeded,
            message: seeded
              ? `Already seeded. Found ${promoCount} promotion packages in earning packages doc.`
              : "Not seeded yet.",
            error: "",
          };
        } else if (script.id === "listingPackages") {
          const earningData = await getEarningPackages(selectedTenant).catch(() => null);
          const seeded = (earningData && earningData.listingPackages && earningData.listingPackages.length > 0) ?? false;
          const listingCount = earningData?.listingPackages?.length ?? 0;
          newStates[script.id] = {
            checking: false,
            busy: false,
            seeded,
            message: seeded
              ? `Already seeded. Found ${listingCount} listing packages in earning packages doc.`
              : "Not seeded yet.",
            error: "",
          };
        } else if (script.id === "botPackages") {
          const earningData = await getEarningPackages(selectedTenant).catch(() => null);
          const seeded = (earningData && earningData.botPackages && earningData.botPackages.length > 0) ?? false;
          const botCount = earningData?.botPackages?.length ?? 0;
          newStates[script.id] = {
            checking: false,
            busy: false,
            seeded,
            message: seeded
              ? `Already seeded. Found ${botCount} bot hero packages in earning packages doc.`
              : "Not seeded yet.",
            error: "",
          };
        } else if (script.id === "leadPackages") {
          const earningData = await getEarningPackages(selectedTenant).catch(() => null);
          const seeded = (earningData && earningData.leadPackages && earningData.leadPackages.length > 0) ?? false;
          const leadCount = earningData?.leadPackages?.length ?? 0;
          newStates[script.id] = {
            checking: false,
            busy: false,
            seeded,
            message: seeded
              ? `Already seeded. Found ${leadCount} lead packages in earning packages doc.`
              : "Not seeded yet.",
            error: "",
          };
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to check seed status.";
        newStates[script.id] = { checking: false, busy: false, seeded: false, message: "", error: message };
      }
    }));
    setSeedStates(newStates);
  }


  async function handleSeed(script: SeedScriptConfig) {
    const current = seedStates[script.id];
    if (current?.seeded || current?.checking) return;
    
    // Prevent seeding when "All Tenants" is selected
    if (tenantId === "all") {
      setSeedStates((prev) => ({
        ...prev,
        [script.id]: {
          ...prev[script.id],
          error: "Please select a specific tenant to seed data.",
        },
      }));
      return;
    }
    
    setSeedStates((prev) => ({ ...prev, [script.id]: { ...prev[script.id], busy: true } }));
    try {
      if (script.id === "languages") {
        const result = await seedLanguages(tenantId);
        setSeedStates((prev) => ({
          ...prev,
          [script.id]: {
            checking: false,
            busy: false,
            seeded: true,
            message: result.added > 0
              ? `Languages seeded. Added ${result.added} languages (${result.skipped} already existed).`
              : `All ${result.skipped} languages already exist — nothing to add.`,
            error: "",
          },
        }));
      } else if (script.id === "competencies") {
        const result = await seedCompetencies(tenantId);
        setSeedStates((prev) => ({
          ...prev,
          [script.id]: {
            checking: false,
            busy: false,
            seeded: true,
            message: result.added > 0
              ? `Competencies seeded. Added ${result.added} competency documents (${result.skipped} already existed).`
              : `All ${result.skipped} competency documents already exist — nothing to add.`,
            error: "",
          },
        }));
      } else if (script.id === "earningPackages") {
        const result = await seedCreditPackages(tenantId);
        setSeedStates((prev) => ({
          ...prev,
          [script.id]: {
            checking: false,
            busy: false,
            seeded: true,
            message: result.status === "already-exists"
              ? `Already seeded. Found ${result.creditPackages} credit packages.`
              : `Credit packages seeded. Added ${result.creditPackages} credit packages.`,
            error: "",
          },
        }));
      } else if (script.id === "promotionPackages") {
        const result = await seedPromotionPackages(tenantId);
        setSeedStates((prev) => ({
          ...prev,
          [script.id]: {
            checking: false,
            busy: false,
            seeded: true,
            message: result.status === "already-exists"
              ? `Already seeded. Found ${result.promotionPackages ?? 3} promotion packages.`
              : `Promotion packages seeded. Added ${result.promotionPackages ?? 3} promotion packages.`,
            error: "",
          },
        }));
      } else if (script.id === "listingPackages") {
        const result = await seedListingPackages(tenantId);
        setSeedStates((prev) => ({
          ...prev,
          [script.id]: {
            checking: false,
            busy: false,
            seeded: true,
            message: result.status === "already-exists"
              ? `Already seeded. Found ${result.listingPackages} listing packages.`
              : `Listing packages seeded. Added ${result.listingPackages} listing packages.`,
            error: "",
          },
        }));
      } else if (script.id === "botPackages") {
        const result = await seedBotPackages(tenantId);
        setSeedStates((prev) => ({
          ...prev,
          [script.id]: {
            checking: false,
            busy: false,
            seeded: true,
            message: result.status === "already-exists"
              ? `Already seeded. Found ${result.botPackages ?? 2} bot hero packages.`
              : `Bot hero packages seeded. Added ${result.botPackages ?? 2} bot hero packages.`,
            error: "",
          },
        }));
      } else if (script.id === "leadPackages") {
        const result = await seedLeadPackages(tenantId);
        setSeedStates((prev) => ({
          ...prev,
          [script.id]: {
            checking: false,
            busy: false,
            seeded: true,
            message: result.status === "already-exists"
              ? `Already seeded. Found ${result.leadPackages ?? 3} lead packages.`
              : `Lead packages seeded. Added ${result.leadPackages ?? 3} lead packages.`,
            error: "",
          },
        }));
      }
    } catch (err) {
      setSeedStates((prev) => ({
        ...prev,
        [script.id]: {
          ...prev[script.id],
          busy: false,
          error: err instanceof Error ? err.message : "Seeding failed.",
        },
      }));
    }
  }

  async function openTaxonomyDialog(mode: TaxonomyDialogMode): Promise<void> {
    if (!mode) return;
    if (tenantId === "all") {
      setSeedStates((prev) => ({
        ...prev,
        taxonomy: {
          ...prev.taxonomy,
          error: "Please select a specific tenant before importing taxonomy.",
        },
      }));
      return;
    }

    setTaxonomyDialogMode(mode);
    setTaxonomyFile(null);
    setTaxonomyDialogError("");
    setTaxonomyResetBlocked(false);
    setTaxonomyResetConfirmationOpen(false);
    if (mode !== "reset") return;

    setTaxonomyDialogBusy(true);
    try {
      const result = await checkTaxonomyReset(tenantId);
      if (!result.canReset) {
        setTaxonomyResetBlocked(true);
        setTaxonomyDialogError(result.message);
      }
    } catch (error) {
      setTaxonomyResetBlocked(true);
      setTaxonomyDialogError(
        error instanceof Error ? error.message : "Unable to check whether this taxonomy can be reset.",
      );
    } finally {
      setTaxonomyDialogBusy(false);
    }
  }

  function closeTaxonomyDialog(): void {
    if (taxonomyDialogBusy) return;
    setTaxonomyDialogMode(null);
    setTaxonomyFile(null);
    setTaxonomyDialogError("");
    setTaxonomyResetBlocked(false);
    setTaxonomyResetConfirmationOpen(false);
  }

  async function handleTaxonomyImport(): Promise<void> {
    if (!taxonomyDialogMode || !taxonomyFile || tenantId === "all") return;
    setTaxonomyDialogBusy(true);
    setTaxonomyDialogError("");
    try {
      const counts = await uploadTaxonomyWorkbook({
        tenantId,
        mode: taxonomyDialogMode,
        file: taxonomyFile,
      });
      setSeedStates((prev) => ({
        ...prev,
        taxonomy: {
          checking: false,
          busy: false,
          seeded: true,
          message: `Taxonomy ${taxonomyDialogMode === "reset" ? "reset" : "seeded"} for this tenant: ${counts.categories} categories, ${counts.subCategories} sub-categories, and ${counts.topics} topics.`,
          error: "",
        },
      }));
      setTaxonomyDialogMode(null);
      setTaxonomyFile(null);
    } catch (error) {
      setTaxonomyDialogError(error instanceof Error ? error.message : "Taxonomy import failed.");
    } finally {
      setTaxonomyDialogBusy(false);
    }
  }

  async function handleTaxonomyTemplateDownload(): Promise<void> {
    setTaxonomyTemplateBusy(true);
    setTaxonomyDialogError("");
    try {
      await downloadTaxonomyTemplate();
    } catch (error) {
      setTaxonomyDialogError(
        error instanceof Error ? error.message : "Failed to download the taxonomy template.",
      );
    } finally {
      setTaxonomyTemplateBusy(false);
    }
  }


  // Filter scripts for selected tenant ("all" shows all scripts)
  const availableScripts = tenantId === "all"
    ? SEED_SCRIPTS
    : SEED_SCRIPTS.filter((s) => s.tenants.includes(tenantId));

  // Map tenant IDs to names for display
  const tenantNameById = new Map(availableTenants.map((t) => [t.id, t.name]));

  return (
    <div className={styles.sectionWrap}>
      {/* Hero Card */}
      <div className={styles.contentBox} style={{ marginBottom: 32 }}>
        <h1 className={styles.title}>Seed Data</h1>
        <p className={styles.subtitle}>
          Populate reference data for a tenant. Select one tenant to view and run its available seed operations. Taxonomy is imported from an Excel workbook.
        </p>
        <div style={{ marginTop: 18, maxWidth: 320 }}>
          <label className={styles.label} htmlFor="tenant-select">Tenant</label>
          <select
            id="tenant-select"
            className={styles.select}
            value={tenantId}
            onChange={(e) => setTenantId(e.target.value)}
            disabled={loadingTenants}
          >
            <option value="all">All Tenants</option>
            {availableTenants.map((tenant) => (
              <option key={tenant.id} value={tenant.id}>{tenant.name}</option>
            ))}
          </select>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: 24, marginTop: 8 }}>
        {availableScripts.map((script) => {
          const state = seedStates[script.id] || INITIAL;
          return (
            <div
              key={script.id}
              className={styles.card}
              style={{ minHeight: 220, display: "flex", flexDirection: "column", gap: 12 }}
            >
              <h3 style={{ margin: 0, fontSize: "1.08rem", fontWeight: 700, color: "#1b4159" }}>{script.displayName}</h3>
              <p style={{ margin: 0, fontSize: "0.92rem", color: "#4d6e86", lineHeight: 1.5 }}>{script.description}</p>
              {tenantId === "all" && (
                <div style={{ fontSize: "0.85rem", color: "#1a6189", margin: "4px 0 0" }}>
                  <b>Available for:</b> {script.tenants.map(tid => tenantNameById.get(tid) || tid).join(", ")}
                </div>
              )}
              {state.message ? (
                <p className={styles.successMsg} style={{ margin: 0 }}>{state.message}</p>
              ) : null}
              {state.error ? (
                <p className={styles.errorMsg} style={{ margin: 0 }}>{state.error}</p>
              ) : null}
              {tenantId === "all" && (
                <p style={{ fontSize: "0.85rem", color: "#e74c3c", margin: 0 }}>Select a tenant to seed</p>
              )}
              {script.id === "taxonomy" ? (
                <div className={styles.actions} style={{ marginTop: "auto" }}>
                  {state.seeded ? (
                    <>
                      <button type="button" className={styles.ghostButton} disabled>
                        Seeded
                      </button>
                      <button
                        type="button"
                        className={styles.button}
                        onClick={() => void openTaxonomyDialog("reset")}
                        disabled={state.checking || tenantId === "all"}
                      >
                        Reset
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className={styles.button}
                      onClick={() => void openTaxonomyDialog("seed")}
                      disabled={state.checking || tenantId === "all"}
                    >
                      {state.checking ? "Checking..." : "Seed Taxonomy"}
                    </button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  className={state.seeded ? styles.ghostButton : styles.button}
                  onClick={() => handleSeed(script)}
                  disabled={state.busy || state.seeded || state.checking}
                  style={{ alignSelf: "flex-start", marginTop: "auto" }}
                >
                  {state.checking
                    ? "Checking..."
                    : state.busy
                      ? "Seeding..."
                      : state.seeded
                        ? "Seeded"
                        : `Seed ${script.displayName}`}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {taxonomyDialogMode ? (
        <div
          className={styles.modalOverlay}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeTaxonomyDialog();
          }}
        >
          <section
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="taxonomy-dialog-title"
          >
            <header className={styles.modalHeader}>
              <div>
                <h3 id="taxonomy-dialog-title">
                  {taxonomyDialogMode === "reset" ? "Reset tenant taxonomy" : "Seed tenant taxonomy"}
                </h3>
                <p className={styles.info} style={{ marginBottom: 0 }}>
                  Selected tenant: <strong>{tenantNameById.get(tenantId) ?? tenantId}</strong>
                </p>
              </div>
              <button
                type="button"
                className={styles.modalCloseButton}
                onClick={closeTaxonomyDialog}
                aria-label="Close taxonomy dialog"
                disabled={taxonomyDialogBusy}
              >
                ×
              </button>
            </header>
            <div className={styles.modalBody}>
              {taxonomyResetConfirmationOpen ? (
                <>
                  <p className={styles.error} role="alert">
                    This will reset all existing taxonomy for{" "}
                    <strong>{tenantNameById.get(tenantId) ?? tenantId}</strong>. The uploaded workbook will replace it.
                    Do you want to continue?
                  </p>
                  {taxonomyDialogError ? (
                    <p className={styles.error} role="alert">{taxonomyDialogError}</p>
                  ) : null}
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={styles.ghostButton}
                      onClick={() => setTaxonomyResetConfirmationOpen(false)}
                      disabled={taxonomyDialogBusy}
                    >
                      Go back
                    </button>
                    <button
                      type="button"
                      className={styles.button}
                      onClick={() => void handleTaxonomyImport()}
                      disabled={taxonomyDialogBusy}
                    >
                      {taxonomyDialogBusy ? "Resetting..." : "Confirm reset"}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {taxonomyDialogMode === "reset" ? (
                    <p className={styles.error}>
                      Reset replaces this tenant’s existing taxonomy. Existing resources linked to its taxonomy prevent reset.
                    </p>
                  ) : (
                    <p className={styles.info}>
                      Upload an Excel workbook to seed taxonomy for this tenant only.
                    </p>
                  )}
                  {taxonomyDialogBusy && !taxonomyFile ? (
                    <p className={styles.info}>Checking reset eligibility...</p>
                  ) : null}
                  <p>
                    <button
                      type="button"
                      className={styles.badgeButton}
                      onClick={() => void handleTaxonomyTemplateDownload()}
                      disabled={taxonomyTemplateBusy || taxonomyDialogBusy}
                    >
                      {taxonomyTemplateBusy ? "Preparing template..." : "Download Excel template"}
                    </button>
                  </p>
                  {!taxonomyResetBlocked ? (
                    <>
                      <label className={styles.label} htmlFor="taxonomy-workbook">
                        Taxonomy workbook (.xlsx)
                      </label>
                      <input
                        id="taxonomy-workbook"
                        className={styles.input}
                        type="file"
                        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                        onChange={(event) => {
                          setTaxonomyFile(event.target.files?.[0] ?? null);
                          setTaxonomyDialogError("");
                        }}
                        disabled={taxonomyDialogBusy}
                      />
                      {taxonomyFile ? (
                        <p className={styles.info}>Selected: {taxonomyFile.name}</p>
                      ) : null}
                    </>
                  ) : null}
                  {taxonomyDialogError ? (
                    <p className={styles.error} role="alert">{taxonomyDialogError}</p>
                  ) : null}
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={styles.ghostButton}
                      onClick={closeTaxonomyDialog}
                      disabled={taxonomyDialogBusy}
                    >
                      Cancel
                    </button>
                    {!taxonomyResetBlocked ? (
                      <button
                        type="button"
                        className={styles.button}
                        onClick={() => {
                          if (taxonomyDialogMode === "reset") {
                            setTaxonomyResetConfirmationOpen(true);
                          } else {
                            void handleTaxonomyImport();
                          }
                        }}
                        disabled={
                          taxonomyDialogBusy ||
                          !taxonomyFile ||
                          (taxonomyDialogMode === "reset" && taxonomyDialogError.length > 0)
                        }
                      >
                        {taxonomyDialogBusy
                          ? "Importing..."
                          : taxonomyDialogMode === "reset"
                            ? "Replace taxonomy"
                            : "Import taxonomy"}
                      </button>
                    ) : null}
                  </div>
                </>
              )}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
