"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import type { TenantConfig } from "@/types/tenant";
import ProgramForm from "@/modules/admin/ProgramForm";
import TenantViewAllHeader from "@/modules/landing/components/ViewAllHeader";
import {
  createProgramFormValues,
  normalizeProgramForm,
  validateProgramForm,
  type ProgramFormErrors,
} from "@/lib/validation/program.schema";
import {
  buildProgramId,
  getProgram,
  saveProgram,
  uploadProgramThumbnail,
  validateThumbnailFile,
} from "@/services/programs.service";
import {
  chargePromotionRequestOnSubmission,
  denyProgramPromotionRequest,
} from "@/services/programPromotionRequests.service";
import { listActivePromotionPackagesForTenant } from "@/services/promotionPackages.service";
import { listActiveListingPackagesForTenant } from "@/services/listingPackages.service";
import { getWalletByUserAndTenant } from "@/services/wallet.service";
import { getTenantCompetencyFrameworkDetails } from "@/services/tenant-competency.service";
import { listCategories, listSubCategories } from "@/services/categories.service";
import { type ProgramFormValues, type ProgramSaveMode } from "@/types/program";
import type { PromotionPackageRecord } from "@/types/promotionPackage";
import type { ListingPackageRecord } from "@/types/listingPackage";
import type { CategoryRecord, SubCategoryRecord } from "@/types/category";
import type { CompetencyLevelOption } from "@/types/competency";
import styles from "@/modules/admin/SuperAdminPortal.module.css";
import { auth, onAuthStateChanged } from "@/lib/auth/client";
import { programToCreatorForm } from "@/modules/resources/catalog-edit";
import { canEditCreatorRecord } from "@/lib/content/creator-ownership";

type Props = {
  config: TenantConfig;
};

type UserRole = "company" | "professional" | "superadmin";

function isAllowedRole(value: unknown): value is UserRole {
  return value === "company" || value === "professional" || value === "superadmin";
}

export default function CreateProgramPage({ config }: Props) {
  const router = useRouter();
  const tenantId = config.id;
  const basePath = `/${tenantId}`;

  const [userRole, setUserRole] = useState<UserRole | null>(null);
  const [editUnavailable, setEditUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [formErrors, setFormErrors] = useState<ProgramFormErrors>({});
  const [formValues, setFormValues] = useState<ProgramFormValues>(
    createProgramFormValues({ tenantId, tenantIds: [tenantId] })
  );
  const [selectedThumbnail, setSelectedThumbnail] = useState<File | null>(null);
  const [promotionPackages, setPromotionPackages] = useState<PromotionPackageRecord[]>([]);
  const [promotionPackagesLoading, setPromotionPackagesLoading] = useState(false);
  const [listingPackages, setListingPackages] = useState<ListingPackageRecord[]>([]);
  const [listingPackagesLoading, setListingPackagesLoading] = useState(false);
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [competencyLevelOptions, setCompetencyLevelOptions] = useState<CompetencyLevelOption[]>([]);
  const [competencyFrameworkName, setCompetencyFrameworkName] = useState<string | null>(null);
  const [subCategories, setSubCategories] = useState<SubCategoryRecord[]>([]);
  const categoryOptionsForTenant = categories.filter((item) => item.tenantId === tenantId);
  const subCategoryOptionsForTenant = subCategories.filter((item) => item.tenantId === tenantId);

  useEffect(() => {
    const storedRoleRaw = sessionStorage.getItem("cs_role");
    if (!isAllowedRole(storedRoleRaw)) {
      router.replace(basePath);
      return;
    }
    let active = true;
    let loadedUserId = "";
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        loadedUserId = "";
        setUserRole(null);
        router.replace(basePath);
        return;
      }
      if (loadedUserId === firebaseUser.uid) return;
      loadedUserId = firebaseUser.uid;
      setUserRole(null);
      setEditUnavailable(false);
      const editId = new URLSearchParams(window.location.search).get("edit")?.trim();
      if (editId) {
        try {
          const record = await getProgram(editId);
          if (!active || loadedUserId !== firebaseUser.uid) return;
          if (!record || !canEditCreatorRecord(record, tenantId, firebaseUser.uid, storedRoleRaw)) {
            setEditUnavailable(true);
          } else {
            setFormValues(programToCreatorForm(record));
          }
        } catch {
          if (!active || loadedUserId !== firebaseUser.uid) return;
          setEditUnavailable(true);
        }
      }
      if (active && loadedUserId === firebaseUser.uid) setUserRole(storedRoleRaw);
    });
    return () => { active = false; unsubscribe(); };
  }, [basePath, router, tenantId]);

  useEffect(() => {
    async function loadPackages(): Promise<void> {
      if (!tenantId) return;
      setPromotionPackagesLoading(true);
      setListingPackagesLoading(true);
      try {
        const [promo, listing] = await Promise.all([
          listActivePromotionPackagesForTenant(tenantId),
          listActiveListingPackagesForTenant(tenantId),
        ]);
        setPromotionPackages(promo.filter((pkg) => pkg.resourceType === "program"));
        setListingPackages(listing.filter((pkg) => pkg.resourceType === "program"));
      } catch (err) {
        console.error("Failed to load packages:", err);
      } finally {
        setPromotionPackagesLoading(false);
        setListingPackagesLoading(false);
      }
    }
    void loadPackages();
  }, [tenantId]);

  useEffect(() => {
    async function loadCompetencyFramework(): Promise<void> {
      const details = await getTenantCompetencyFrameworkDetails(tenantId);
      setCompetencyLevelOptions(details.options);
      setCompetencyFrameworkName(details.framework?.competencyName ?? null);
    }

    void loadCompetencyFramework();
  }, [tenantId]);

  useEffect(() => {
    async function loadCategoryOptions(): Promise<void> {
      try {
        const [nextCategories, nextSubCategories] = await Promise.all([
          listCategories(),
          listSubCategories(),
        ]);
        setCategories(nextCategories);
        setSubCategories(nextSubCategories);
      } catch (loadError) {
        console.error("Failed to load category options:", loadError);
      }
    }

    void loadCategoryOptions();
  }, []);

  function updateField<K extends keyof ProgramFormValues>(field: K, nextValue: ProgramFormValues[K]): void {
    setFormValues((prev) => ({ ...prev, [field]: nextValue }));
  }

  function handleThumbnailSelection(file: File | null): void {
    setFormErrors((prev) => ({ ...prev, thumbnailUrl: undefined }));
    if (!file) { setSelectedThumbnail(null); return; }
    const validationError = validateThumbnailFile(file);
    if (validationError) {
      setSelectedThumbnail(null);
      setFormErrors((prev) => ({ ...prev, thumbnailUrl: validationError }));
      return;
    }
    setSelectedThumbnail(file);
  }

  function removeCurrentThumbnail(): void {
    setSelectedThumbnail(null);
    setFormValues((prev) => ({ ...prev, thumbnailUrl: "", thumbnailPath: "" }));
    setFormErrors((prev) => ({ ...prev, thumbnailUrl: undefined }));
  }

  async function validatePromotionCredits(values: ProgramFormValues): Promise<string | null> {
    if (!values.promoted || !values.promotionPackageId) return null;
    const uid = auth.currentUser?.uid;
    if (!uid) return "Unable to verify wallet. Please sign in again.";
    const wallet = await getWalletByUserAndTenant({ userId: uid, tenantId: values.tenantId });
    const availableCoins = wallet?.availableCoins ?? 0;
    const selectedPackage = promotionPackages.find((pkg) => pkg.id === values.promotionPackageId);
    if (!selectedPackage) return "Selected promotion package is unavailable.";
    if (availableCoins < selectedPackage.costCredits) {
      return `Not enough credits. Required: ${selectedPackage.costCredits}, Available: ${availableCoins}.`;
    }
    return null;
  }

  async function submit(): Promise<void> {
    setBusy(true);
    setError("");
    setMessage("");

    try {
      const mode: ProgramSaveMode = formValues.published ? "publish" : "draft";
      const isSuperAdmin = userRole === "superadmin";

      const preliminaryErrors = validateProgramForm(formValues, mode, {
        hasSelectedThumbnail: Boolean(selectedThumbnail),
        isSuperAdmin,
      });
      if (Object.keys(preliminaryErrors).length > 0) {
        setFormErrors(preliminaryErrors);
        return;
      }

      const isExisting = Boolean(formValues.id);
      const creditError = isExisting ? null : await validatePromotionCredits(formValues);
      if (creditError) {
        setFormErrors((prev) => ({ ...prev, promotionPackageId: creditError }));
        setFormValues((prev) => ({ ...prev, promoted: false, promotionStatus: "none" }));
        return;
      }

      const nextId = formValues.id || buildProgramId();
      let nextThumbnailUrl = formValues.thumbnailUrl || "";
      let nextThumbnailPath = formValues.thumbnailPath || "";

      if (selectedThumbnail) {
        setUploadBusy(true);
        const uploadResult = await uploadProgramThumbnail({
          tenantId: formValues.tenantIds[0] || formValues.tenantId,
          programId: nextId,
          file: selectedThumbnail,
        });
        nextThumbnailUrl = uploadResult.thumbnailUrl;
        nextThumbnailPath = uploadResult.thumbnailPath;
      }

      const nextFormValues = { ...formValues, id: nextId, thumbnailUrl: nextThumbnailUrl, thumbnailPath: nextThumbnailPath };
      const payload = normalizeProgramForm(nextFormValues, mode, isSuperAdmin);
      const categoryName = categoryOptionsForTenant.find((item) => item.id === payload.categoryId)?.name ?? null;
      const subCategoryName = subCategoryOptionsForTenant.find((item) => item.id === payload.subCategoryId)?.name ?? null;
      await saveProgram({ ...payload, categoryName, subCategoryName }, mode, isExisting);

      if (!isExisting && payload.promotionStatus === "requested" && nextId) {
        const operatorId = auth.currentUser?.uid ?? "system";
        try {
          await chargePromotionRequestOnSubmission({ resourceType: "program", resourceId: nextId, operatorId });
        } catch (chargeError) {
          await denyProgramPromotionRequest({ programId: nextId, operatorId });
          throw chargeError;
        }
      }

      const publicationStatus = formValues.published
        ? (formValues.visibility === "private" ? " and published privately" : " and submitted for listing approval")
        : " as draft";
      setMessage(isExisting ? "Program updated." : `Program created${publicationStatus}.`);
      setTimeout(() => router.push(`${basePath}/manage-resources`), 1500);
    } catch (submitError) {
      console.error(submitError);
      const callableError = submitError as { message?: string; details?: { fieldErrors?: Record<string, string>; issues?: string[] } };
      const fieldErrors = callableError.details?.fieldErrors ?? {};
      const detailsIssues = callableError.details?.issues ?? [];
      if (Object.keys(fieldErrors).length > 0) {
        setFormErrors((prev) => ({ ...prev, ...fieldErrors }));
        setError("Please fix the highlighted fields.");
      } else if (detailsIssues.length > 0) {
        const issueMessage = detailsIssues.join(" ");
        setError(issueMessage);
        setFormErrors((prev) => ({ ...prev, form: issueMessage }));
      } else {
        const messageText = callableError.message || "Program save failed.";
        setError(messageText);
        setFormErrors((prev) => ({ ...prev, form: messageText }));
      }
    } finally {
      setBusy(false);
      setUploadBusy(false);
    }
  }

  if (!userRole) return null;

  return (
    <div>
      <TenantViewAllHeader config={config} currentPage="programs" onSignInRegister={() => undefined} />
      <div style={{ maxWidth: 900, margin: "0 auto", padding: "2rem 1rem" }}>
        <div className={styles.card}>
          <h2>{formValues.id ? "Edit Program" : "Create Program"}</h2>
          <p className={styles.subtitle}>
            Programs you create will be available within your workspace scope. They will appear in the wider catalogue only after a listing package is selected and approved.
          </p>
          {formValues.id ? <p className={styles.subtitle}>Pricing, visibility and placement are locked during editing.</p> : null}
          {error ? <p className={styles.error}>{error}</p> : null}
          {message ? <p className={styles.info}>{message}</p> : null}
          {editUnavailable ? <p className={styles.error}>This program is unavailable for editing in this studio.</p> : <ProgramForm
            tenants={[{ id: tenantId, tenantId, tenantName: config.name, status: "active" }]}
            value={formValues}
            errors={formErrors}
            busy={busy}
            uploadBusy={uploadBusy}
            editing={Boolean(formValues.id)}
            lockPlacement={Boolean(formValues.id)}
            thumbnailName={selectedThumbnail?.name ?? null}
            promotionPackages={promotionPackages}
            promotionPackagesLoading={promotionPackagesLoading}
            listingPackages={listingPackages}
            listingPackagesLoading={listingPackagesLoading}
            competencyLevelOptions={competencyLevelOptions}
            competencyFrameworkName={competencyFrameworkName}
            categories={categoryOptionsForTenant}
            subCategories={subCategoryOptionsForTenant}
            onChange={updateField}
            onThumbnailSelect={handleThumbnailSelection}
            onRemoveThumbnail={removeCurrentThumbnail}
            onCancel={() => router.push(`${basePath}/manage-resources`)}
            onSave={() => void submit()}
          />}
        </div>
      </div>
    </div>
  );
}
