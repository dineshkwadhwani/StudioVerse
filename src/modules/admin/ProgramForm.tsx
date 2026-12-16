"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./SuperAdminPortal.module.css";

import { getWalletByUserAndTenant } from "@/services/wallet.service";
import { listLanguages } from "@/services/languages.service";
import {
  PROGRAM_LISTING_STATUS_LABELS,
  PROGRAM_DELIVERY_TYPES,
  PROGRAM_DELIVERY_TYPE_LABELS,
  PROGRAM_DURATION_UNITS,
  PROGRAM_DURATION_UNIT_LABELS,
  PROGRAM_PROMOTION_STATUS_LABELS,
  PROGRAM_STATUS_LABELS,
  PROGRAM_VISIBILITY_LABELS,
  type ProgramFormValues,
  type ProgramFormValues as ProgramValues,
} from "@/types/program";
import type { PromotionPackageRecord } from "@/types/promotionPackage";
import type { ListingPackageRecord } from "@/types/listingPackage";
import type { CategoryRecord, SubCategoryRecord, TopicRecord } from "@/types/category";
import type { LanguageRecord } from "@/services/languages.service";
import type {ProgramFormErrors} from "@/lib/validation/program.schema";
import type { CompetencyLevelOption } from "@/types/competency";
import { auth } from "@/lib/auth/client";

type TenantOption = {
  id: string;
  tenantId: string;
  tenantName: string;
  status: string;
};

type ProgramFormProps = {
  tenants: TenantOption[];
  value: ProgramValues;
  errors: ProgramFormErrors;
  busy: boolean;
  uploadBusy: boolean;
  editing: boolean;
  lockPlacement?: boolean;
  thumbnailName: string | null;
  promotionPackages: PromotionPackageRecord[];
  promotionPackagesLoading: boolean;
  listingPackages: ListingPackageRecord[];
  listingPackagesLoading: boolean;
  categories?: CategoryRecord[];
  competencyLevelOptions?: CompetencyLevelOption[];
  competencyFrameworkName?: string | null;
  subCategories?: SubCategoryRecord[];
  topics?: TopicRecord[];
  languages?: LanguageRecord[];
  onChange: <K extends keyof ProgramFormValues>(field: K, nextValue: ProgramFormValues[K]) => void;
  onThumbnailSelect: (file: File | null) => void;
  onRemoveThumbnail: () => void;
  onCancel: () => void;
  onSave: () => void;
};

export default function ProgramForm({
  tenants,
  value,
  errors,
  busy,
  uploadBusy,
  editing,
  lockPlacement = false,
  thumbnailName,
  promotionPackages,
  promotionPackagesLoading,
  listingPackages,
  listingPackagesLoading,
  categories = [],
  competencyLevelOptions = [],
  competencyFrameworkName = null,
  subCategories = [],
  topics = [],
  languages = [],
  onChange,
  onThumbnailSelect,
  onRemoveThumbnail,
  onCancel,
  onSave,
}: ProgramFormProps) {
  const [promotionCreditError, setPromotionCreditError] = useState("");
  const activeTenants = tenants.filter((tenant) => tenant.status === "active");
  const primaryTenantId = value.tenantId;
  const selectedTenantIds = Array.isArray(value.tenantIds)
    ? value.tenantIds
    : value.tenantId
    ? [value.tenantId]
    : [];
  const selectedTenantIdsWithPrimary = primaryTenantId && !selectedTenantIds.includes(primaryTenantId)
    ? [primaryTenantId, ...selectedTenantIds]
    : selectedTenantIds;
  const visibleSubCategories = subCategories.filter((item) => item.categoryId === value.categoryId);
  const fieldRefs = useRef<
    Partial<Record<keyof ProgramFormValues, HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null>>
  >({});

  function toggleTenantSelection(tenantId: string): void {
    const current = selectedTenantIdsWithPrimary;
    const hasTenant = current.includes(tenantId);
    const nextTenantIds = hasTenant
      ? current.filter((id) => id !== tenantId)
      : [...current, tenantId];

    if (editing && primaryTenantId) {
      if (!nextTenantIds.includes(primaryTenantId)) {
        return;
      }
      onChange("tenantIds", nextTenantIds);
      onChange("tenantId", primaryTenantId);
      return;
    }

    onChange("tenantIds", nextTenantIds);
    onChange("tenantId", nextTenantIds[0] ?? "");
  }

  useEffect(() => {
    const focusOrder: Array<keyof ProgramFormValues> = [
      "tenantId",
      "name",
        "competencyLevel",
      "shortDescription",
      "longDescription",
      "durationValue",
      "details",
      "videoUrl",
      "creditsRequired",
      "availableFrom",
      "expiresAt",
      "facilitatorName",
      "thumbnailUrl",
      "promoted",
      "promotionPackageId",
      "published",
      "visibility",
    ];

    const firstFieldWithError = focusOrder.find((field) => Boolean(errors[field]));
    if (!firstFieldWithError) {
      return;
    }

    const element = fieldRefs.current[firstFieldWithError];
    if (element) {
      element.focus({ preventScroll: true });
      element.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [errors]);

  async function validatePromotionCredits(packageId: string): Promise<string | null> {
    if (!packageId) {
      return null;
    }

    const role = typeof window !== "undefined" ? sessionStorage.getItem("cs_role") : null;
    const requiresCreditCheck = role === "company" || role === "professional";
    if (!requiresCreditCheck) {
      return null;
    }

    const selectedPackage = promotionPackages.find((pkg) => pkg.id === packageId);
    if (!selectedPackage) {
      return "Selected promotion package is unavailable.";
    }

    const uid = auth.currentUser?.uid;
    if (!uid) {
      return "Unable to verify wallet. Please sign in again.";
    }

    const wallet = await getWalletByUserAndTenant({ userId: uid, tenantId: value.tenantId });
    const availableCoins = wallet?.availableCoins ?? 0;
    if (availableCoins < selectedPackage.costCredits) {
      return `Not enough credits. Required: ${selectedPackage.costCredits}, Available: ${availableCoins}.`;
    }

    return null;
  }

  return (
    <div className={styles.modalOverlay}>
      <section className={styles.modal}>
        <div className={styles.modalHeader}>
          <h3 style={{ margin: 0 }}>{editing ? "Edit Program" : "Create Program"}</h3>
          <button
            type="button"
            className={styles.modalCloseButton}
            onClick={onCancel}
            disabled={busy || uploadBusy}
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <div style={{ overflowY: "auto", flex: 1 }}>
          <fieldset style={{ border: "1px solid #c6dcea", borderRadius: 12, padding: "14px 16px", marginBottom: 14 }}>
            <legend style={{ fontWeight: 700, padding: "0 6px" }}>Tenant</legend>

            <label className={styles.label} htmlFor="program-tenant">
              Tenants
            </label>
            <div
              id="program-tenant"
              className={`${styles.controlCard} ${errors.tenantId ? styles.inputError : ""}`}
            >
              <div className={styles.radioRow}>
                {activeTenants.map((tenant) => {
                  const isPrimaryTenant = editing && primaryTenantId === tenant.tenantId;

                  return (
                    <label key={tenant.id} className={styles.radioPill}>
                      <input
                        type="checkbox"
                        checked={selectedTenantIdsWithPrimary.includes(tenant.tenantId)}
                        onChange={() => toggleTenantSelection(tenant.tenantId)}
                        disabled={busy || isPrimaryTenant}
                      />
                      <span>{tenant.tenantName}</span>
                      {isPrimaryTenant ? <span className={styles.primaryLockBadge}>Primary (locked)</span> : null}
                    </label>
                  );
                })}
              </div>
            </div>
            {errors.tenantId ? <p className={styles.error}>{errors.tenantId}</p> : null}
          </fieldset>

          <fieldset style={{ border: "1px solid #c6dcea", borderRadius: 12, padding: "14px 16px", marginBottom: 14 }}>
            <legend style={{ fontWeight: 700, padding: "0 6px" }}>Program</legend>

            <label className={styles.label} htmlFor="program-name">
              Program Name
            </label>
            <input
              id="program-name"
              ref={(element) => {
                fieldRefs.current.name = element;
              }}
              className={`${styles.input} ${errors.name ? styles.inputError : ""}`}
              value={value.name}
              onChange={(event) => onChange("name", event.target.value)}
              disabled={busy}
            />
            {errors.name ? <p className={styles.error}>{errors.name}</p> : null}

            <label className={styles.label} htmlFor="program-short-description">
              Short Description
            </label>
            <textarea
              id="program-short-description"
              ref={(element) => {
                fieldRefs.current.shortDescription = element;
              }}
              className={`${styles.input} ${errors.shortDescription ? styles.inputError : ""}`}
              value={value.shortDescription}
              onChange={(event) => onChange("shortDescription", event.target.value)}
              rows={3}
              disabled={busy}
            />
            {errors.shortDescription ? <p className={styles.error}>{errors.shortDescription}</p> : null}

            <label className={styles.label} htmlFor="program-long-description">
              Long Description
            </label>
            <textarea
              id="program-long-description"
              ref={(element) => {
                fieldRefs.current.longDescription = element;
              }}
              className={`${styles.input} ${errors.longDescription ? styles.inputError : ""}`}
              value={value.longDescription}
              onChange={(event) => onChange("longDescription", event.target.value)}
              rows={5}
              disabled={busy}
            />
            {errors.longDescription ? <p className={styles.error}>{errors.longDescription}</p> : null}
          </fieldset>

          <fieldset style={{ border: "1px solid #c6dcea", borderRadius: 12, padding: "14px 16px", marginBottom: 14 }}>
            <legend style={{ fontWeight: 700, padding: "0 6px" }}>Program Details</legend>

            <label className={styles.label} htmlFor="program-details">
              Details
            </label>
            <textarea
              id="program-details"
              ref={(element) => {
                fieldRefs.current.details = element;
              }}
              className={`${styles.input} ${errors.details ? styles.inputError : ""}`}
              value={value.details}
              onChange={(event) => onChange("details", event.target.value)}
              rows={4}
              disabled={busy}
            />
            {errors.details ? <p className={styles.error}>{errors.details}</p> : null}

            <label className={styles.label} htmlFor="program-visibility">
              Visibility
            </label>
            <select
              id="program-visibility"
              ref={(element) => {
                fieldRefs.current.visibility = element;
              }}
              className={styles.select}
              value={value.visibility}
              onChange={(event) => {
                const nextVisibility = event.target.value as ProgramFormValues["visibility"];
                onChange("visibility", nextVisibility);
                if (nextVisibility === "private") {
                  onChange("listingPackageId", "");
                  onChange("listingStatus", "none");
                }
              }}
              disabled={busy || lockPlacement}
            >
              <option value="public">{PROGRAM_VISIBILITY_LABELS.public}</option>
              <option value="private">{PROGRAM_VISIBILITY_LABELS.private}</option>
            </select>
            <p className={styles.subtitle}>
              Private programs stay inside the managed workspace. Public programs appear in the tenant catalogue only after a listing package is selected and approved.
            </p>
            {errors.visibility ? <p className={styles.error}>{errors.visibility}</p> : null}

            <div className={styles.actions}>
              <div style={{ flex: 1, minWidth: 180 }}>
                <label className={styles.label} htmlFor="program-category">
                  Category
                </label>
                <select
                  id="program-category"
                  className={styles.select}
                  value={value.categoryId}
                  onChange={(event) => {
                    onChange("categoryId", event.target.value);
                    onChange("subCategoryId", "");
                  }}
                  disabled={busy}
                >
                  <option value="">Select category</option>
                  {categories.map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
              </div>

              <div style={{ flex: 1, minWidth: 180 }}>
                <label className={styles.label} htmlFor="program-sub-category">
                  Sub Category
                </label>
                <select
                  id="program-sub-category"
                  className={styles.select}
                  value={value.subCategoryId}
                  onChange={(event) => {
                    onChange("subCategoryId", event.target.value);
                    onChange("topicIds", []);
                  }}
                  disabled={busy || !value.categoryId}
                >
                  <option value="">Select sub category</option>
                  {visibleSubCategories.map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
              </div>
            </div>

            {topics.length > 0 ? (
              <div style={{ marginTop: 10 }}>
                <label className={styles.label}>Topics</label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {topics.map((topic) => {
                    const selected = Array.isArray(value.topicIds) && value.topicIds.includes(topic.id);
                    return (
                      <button
                        key={topic.id}
                        type="button"
                        style={{
                          border: selected ? "1px solid #1b4159" : "1px solid #c6dcea",
                          background: selected ? "#1b4159" : "#f4f9fd",
                          color: selected ? "#fff" : "#1b4159",
                          borderRadius: 999,
                          padding: "6px 14px",
                          fontWeight: 600,
                          cursor: "pointer",
                          fontSize: "0.85rem",
                        }}
                        disabled={busy}
                        onClick={() => {
                          const current = Array.isArray(value.topicIds) ? value.topicIds : [];
                          const next = selected
                            ? current.filter((id) => id !== topic.id)
                            : [...current, topic.id];
                          onChange("topicIds", next);
                        }}
                      >
                        {topic.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div style={{ marginTop: 16 }}>
              <label className={styles.label} htmlFor="program-language">
                Language
              </label>
              <select
                id="program-language"
                className={styles.select}
                value={value.language}
                onChange={(event) => onChange("language", event.target.value)}
                disabled={busy}
              >
                <option value="">Select language</option>
                {languages.map((lang) => (
                  <option key={lang.id} value={lang.code}>{lang.name}</option>
                ))}
              </select>
              {errors.language ? <p className={styles.error}>{errors.language}</p> : null}
            </div>
            <div style={{ marginTop: 16 }}>
              <label className={styles.label} htmlFor="program-competency-level">
                Competency Level
              </label>
              <select
                id="program-competency-level"
                ref={(element) => {
                  fieldRefs.current.competencyLevel = element;
                }}
                className={`${styles.select} ${errors.competencyLevel ? styles.inputError : ""}`}
                value={value.competencyLevel}
                onChange={(event) => onChange("competencyLevel", event.target.value)}
                disabled={busy}
              >
                {competencyLevelOptions.map((option) => (
                  <option key={option.value} value={String(option.value)}>
                    {option.label} (Level {option.value})
                  </option>
                ))}
              </select>
              <p className={styles.subtitle}>
                Framework: {competencyFrameworkName || "Default Level Scale"}
              </p>
              {errors.competencyLevel ? <p className={styles.error}>{errors.competencyLevel}</p> : null}
            </div>

            <label className={styles.label} htmlFor="program-thumbnail">
              Thumbnail
            </label>
            <input
              id="program-thumbnail"
              ref={(element) => {
                fieldRefs.current.thumbnailUrl = element;
              }}
              className={`${styles.input} ${errors.thumbnailUrl ? styles.inputError : ""}`}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => onThumbnailSelect(event.target.files?.[0] ?? null)}
              disabled={busy || uploadBusy}
            />
            <p className={styles.subtitle}>
              {thumbnailName
                ? `Selected thumbnail: ${thumbnailName}`
                : value.thumbnailUrl
                  ? "Existing thumbnail will be kept unless you upload a replacement."
                  : "Upload a JPG, PNG, or WebP image up to 2MB."}
            </p>
            {value.thumbnailUrl && !thumbnailName ? (
              <button
                type="button"
                className={styles.ghostButton}
                onClick={onRemoveThumbnail}
                disabled={busy || uploadBusy}
              >
                Remove current thumbnail
              </button>
            ) : null}
            {errors.thumbnailUrl ? <p className={styles.error}>{errors.thumbnailUrl}</p> : null}

            <div className={styles.actions}>
              <div style={{ flex: 1, minWidth: 180 }}>
                <label className={styles.label} htmlFor="program-video-url">
                  Video URL
                </label>
                <input
                  id="program-video-url"
                  ref={(element) => {
                    fieldRefs.current.videoUrl = element;
                  }}
                  className={styles.input}
                  value={value.videoUrl}
                  onChange={(event) => onChange("videoUrl", event.target.value)}
                  disabled={busy}
                />
                {errors.videoUrl ? <p className={styles.error}>{errors.videoUrl}</p> : null}
              </div>

              <div style={{ flex: 1, minWidth: 180 }}>
                <label className={styles.label} htmlFor="program-credits-required">
                  Credits Required
                </label>
                <input
                  id="program-credits-required"
                  ref={(element) => {
                    fieldRefs.current.creditsRequired = element;
                  }}
                  className={`${styles.input} ${errors.creditsRequired ? styles.inputError : ""}`}
                  value={value.creditsRequired}
                  onChange={(event) => onChange("creditsRequired", event.target.value)}
                  inputMode="numeric"
                  disabled={busy || lockPlacement}
                />
                {errors.creditsRequired ? <p className={styles.error}>{errors.creditsRequired}</p> : null}
              </div>
            </div>

            <div className={styles.actions}>
              <div style={{ flex: 1, minWidth: 180 }}>
                <label className={styles.label} htmlFor="program-available-from">
                  Available From
                </label>
                <input
                  id="program-available-from"
                  ref={(element) => {
                    fieldRefs.current.availableFrom = element;
                  }}
                  className={`${styles.input} ${errors.availableFrom ? styles.inputError : ""}`}
                  type="date"
                  value={value.availableFrom}
                  onChange={(event) => onChange("availableFrom", event.target.value)}
                  disabled={busy}
                />
                {errors.availableFrom ? <p className={styles.error}>{errors.availableFrom}</p> : null}
              </div>

              <div style={{ flex: 1, minWidth: 180 }}>
                <label className={styles.label} htmlFor="program-expires-at">
                  Expire Date
                </label>
                <input
                  id="program-expires-at"
                  ref={(element) => {
                    fieldRefs.current.expiresAt = element;
                  }}
                  className={`${styles.input} ${errors.expiresAt ? styles.inputError : ""}`}
                  type="date"
                  value={value.expiresAt}
                  onChange={(event) => onChange("expiresAt", event.target.value)}
                  disabled={busy}
                />
                {errors.expiresAt ? <p className={styles.error}>{errors.expiresAt}</p> : null}
              </div>
            </div>

            <div className={styles.actions}>
              <div style={{ flex: 1, minWidth: 180 }}>
                <label className={styles.label} htmlFor="program-facilitator-name">
                  Facilitator Name
                </label>
                <input
                  id="program-facilitator-name"
                  ref={(element) => {
                    fieldRefs.current.facilitatorName = element;
                  }}
                  className={styles.input}
                  value={value.facilitatorName}
                  onChange={(event) => onChange("facilitatorName", event.target.value)}
                  disabled={busy}
                />
              </div>
            </div>

            <label className={styles.label} htmlFor="program-delivery-type">
              Delivery Type
            </label>
            <select
              id="program-delivery-type"
              className={styles.select}
              value={value.deliveryType}
              onChange={(event) => onChange("deliveryType", event.target.value as ProgramFormValues["deliveryType"])}
              disabled={busy}
            >
              {PROGRAM_DELIVERY_TYPES.map((deliveryType) => (
                <option key={deliveryType} value={deliveryType}>
                  {PROGRAM_DELIVERY_TYPE_LABELS[deliveryType]}
                </option>
              ))}
            </select>

            <div className={styles.actions}>
              <div style={{ flex: 1, minWidth: 160 }}>
                <label className={styles.label} htmlFor="program-duration-value">
                  Duration Value
                </label>
                <input
                  id="program-duration-value"
                  ref={(element) => {
                    fieldRefs.current.durationValue = element;
                  }}
                  className={styles.input}
                  value={value.durationValue}
                  onChange={(event) => onChange("durationValue", event.target.value)}
                  inputMode="numeric"
                  disabled={busy}
                />
                {errors.durationValue ? <p className={styles.error}>{errors.durationValue}</p> : null}
              </div>

              <div style={{ flex: 1, minWidth: 160 }}>
                <label className={styles.label} htmlFor="program-duration-unit">
                  Duration Unit
                </label>
                <select
                  id="program-duration-unit"
                  className={styles.select}
                  value={value.durationUnit}
                  onChange={(event) => onChange("durationUnit", event.target.value as ProgramFormValues["durationUnit"])}
                  disabled={busy}
                >
                  {PROGRAM_DURATION_UNITS.map((durationUnit) => (
                    <option key={durationUnit} value={durationUnit}>
                      {PROGRAM_DURATION_UNIT_LABELS[durationUnit]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </fieldset>

          <fieldset style={{ border: "1px solid #c6dcea", borderRadius: 12, padding: "14px 16px", marginBottom: 14 }}>
            <legend style={{ fontWeight: 700, padding: "0 6px" }}>Publish</legend>

            <div className={styles.actions} style={{ alignItems: "center", marginBottom: 12 }}>
              <label className={styles.radioPill}>
                <input
                  type="checkbox"
                  ref={(element) => {
                    fieldRefs.current.published = element;
                  }}
                  checked={value.published}
                  onChange={(event) => {
                    const nextPublished = event.target.checked;
                    onChange("published", nextPublished);
                    if (!nextPublished) {
                      onChange("listingPackageId", "");
                      onChange("listingStatus", "none");
                    }
                  }}
                  disabled={busy || (lockPlacement && (value.visibility === "public" || value.listingStatus !== "none"))}
                />
                Publish now
              </label>
              <span className={styles.statusBadge}>{PROGRAM_STATUS_LABELS[value.status]}</span>
              {value.listingStatus === "requested" ? <span className={styles.statusBadge}>Under Review</span> : null}
            </div>

            {value.published && value.visibility === "public" ? (
              <>
                <p className={styles.subtitle}>
                  Public published programs require a listing package before they can be submitted for catalogue approval.
                </p>
                <label className={styles.label} htmlFor="program-listing-package">
                  Listing Package
                </label>
                <select
                  id="program-listing-package"
                  className={`${styles.select} ${errors.listingPackageId ? styles.inputError : ""}`}
                  value={value.listingPackageId}
                  onChange={(event) => onChange("listingPackageId", event.target.value)}
                  disabled={busy || lockPlacement || listingPackagesLoading || !value.tenantId}
                >
                  <option value="">
                    {value.tenantId ? "Select listing package" : "Select tenant first"}
                  </option>
                  {listingPackages.map((pkg) => (
                    <option key={pkg.id} value={pkg.id}>
                      {pkg.name} • {pkg.durationValue} {pkg.durationUnit} • {pkg.costCredits} credits
                    </option>
                  ))}
                </select>
                {errors.listingPackageId ? <p className={styles.error}>{errors.listingPackageId}</p> : null}
                {!listingPackagesLoading && value.tenantId && listingPackages.length === 0 ? (
                  <p className={styles.subtitle}>No active Program listing packages found for this tenant.</p>
                ) : null}
              </>
            ) : value.published ? (
              <p className={styles.subtitle}>
                This program will stay published as a private workspace-only program and does not need a listing package.
              </p>
            ) : null}
          </fieldset>

          <fieldset disabled={lockPlacement} style={{ border: "1px solid #c6dcea", borderRadius: 12, padding: "14px 16px", marginBottom: 14 }}>
            <legend style={{ fontWeight: 700, padding: "0 6px" }}>Promotion</legend>

            <div className={styles.actions} style={{ alignItems: "center", marginBottom: 12 }}>
              <label className={styles.radioPill}>
                <input
                  type="checkbox"
                  ref={(element) => {
                    fieldRefs.current.promoted = element;
                  }}
                  checked={value.promoted}
                  onChange={async (event) => {
                    const isPromoted = event.target.checked;

                    if (isPromoted && value.promotionPackageId) {
                      const creditError = await validatePromotionCredits(value.promotionPackageId);
                      if (creditError) {
                        setPromotionCreditError(creditError);
                        onChange("promoted", false);
                        onChange("promotionStatus", "none");
                        return;
                      }
                    }

                    setPromotionCreditError("");
                    onChange("promoted", isPromoted);
                    onChange("promotionStatus", isPromoted ? "requested" : "none");
                    if (!isPromoted) {
                      onChange("promotionPackageId", "");
                    }
                  }}
                  disabled={busy}
                />
                Promote now
              </label>
            </div>
            {promotionCreditError ? <p className={styles.error}>{promotionCreditError}</p> : null}

            {value.promoted ? (
              <>
                <label className={styles.label} htmlFor="program-promotion-package">
                  Promotion Package
                </label>
                <select
                  id="program-promotion-package"
                  ref={(element) => {
                    fieldRefs.current.promotionPackageId = element;
                  }}
                  className={`${styles.select} ${errors.promotionPackageId ? styles.inputError : ""}`}
                  value={value.promotionPackageId}
                  onChange={async (event) => {
                    const nextPackageId = event.target.value;
                    onChange("promotionPackageId", nextPackageId);

                    if (!value.promoted || !nextPackageId) {
                      setPromotionCreditError("");
                      return;
                    }

                    const creditError = await validatePromotionCredits(nextPackageId);
                    if (creditError) {
                      setPromotionCreditError(creditError);
                      onChange("promoted", false);
                      onChange("promotionStatus", "none");
                      return;
                    }

                    setPromotionCreditError("");
                  }}
                  disabled={busy || promotionPackagesLoading || !value.tenantId}
                >
                  <option value="">
                    {value.tenantId ? "Select promotion package" : "Select tenant first"}
                  </option>
                  {promotionPackages.map((pkg) => (
                    <option key={pkg.id} value={pkg.id}>
                      {pkg.name} • {pkg.durationValue} {pkg.durationUnit} • {pkg.costCredits} credits
                    </option>
                  ))}
                </select>
                {errors.promotionPackageId ? <p className={styles.error}>{errors.promotionPackageId}</p> : null}
                {!promotionPackagesLoading && value.tenantId && promotionPackages.length === 0 ? (
                  <p className={styles.subtitle}>No active Program promotion packages found for this tenant.</p>
                ) : null}
              </>
            ) : null}
          </fieldset>

          <div className={styles.emptyCard} style={{ marginBottom: 12 }}>
            <p className={styles.userMeta}>Ownership Scope: platform</p>
            <p className={styles.userMeta}>Visibility: {PROGRAM_VISIBILITY_LABELS[value.visibility]}</p>
            <p className={styles.userMeta}>Promotion: {PROGRAM_PROMOTION_STATUS_LABELS[value.promotionStatus]}</p>
            <p className={styles.userMeta}>Listing: {PROGRAM_LISTING_STATUS_LABELS[value.listingStatus]}</p>
          </div>

          {errors.form ? <p className={styles.error}>{errors.form}</p> : null}
        </div>

        <div className={styles.actions}>
          <button type="button" className={styles.ghostButton} onClick={onCancel} disabled={busy || uploadBusy}>
            Cancel
          </button>
          <button type="button" className={styles.button} onClick={onSave} disabled={busy || uploadBusy}>
            {busy || uploadBusy ? "Working..." : editing ? "Update" : "Create"}
          </button>
        </div>
      </section>
    </div>
  );
}
