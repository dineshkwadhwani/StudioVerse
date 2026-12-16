"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./SuperAdminPortal.module.css";

import { getWalletByUserAndTenant } from "@/services/wallet.service";
import type { LanguageRecord } from "@/services/languages.service";
import {
  EVENT_LISTING_STATUS_LABELS,
  EVENT_SOURCES,
  EVENT_SOURCE_LABELS,
  EVENT_TYPES,
  EVENT_PROMOTION_STATUS_LABELS,
  EVENT_TYPE_LABELS,
  EVENT_STATUS_LABELS,
  EVENT_VISIBILITY_LABELS,
  type EventFormValues,
} from "@/types/event";
import type { PromotionPackageRecord } from "@/types/promotionPackage";
import type { ListingPackageRecord } from "@/types/listingPackage";
import type { CategoryRecord, SubCategoryRecord, TopicRecord } from "@/types/category";
import type { EventFormErrors } from "@/lib/validation/event.schema";
import type { CompetencyLevelOption } from "@/types/competency";
import { auth } from "@/lib/auth/client";

type TenantOption = {
  id: string;
  tenantId: string;
  tenantName: string;
  status: string;
};

type EventFormProps = {
  tenants: TenantOption[];
  value: EventFormValues;
  errors: EventFormErrors;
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
  onChange: <K extends keyof EventFormValues>(field: K, nextValue: EventFormValues[K]) => void;
  onThumbnailSelect: (file: File | null) => void;
  onRemoveThumbnail: () => void;
  onCancel: () => void;
  onSave: () => void;
};

export default function EventForm({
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
}: EventFormProps) {
  const [promotionCreditError, setPromotionCreditError] = useState("");
  const activeTenants = tenants.filter((t) => t.status === "active");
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

  // ---- Auto-focus first field with an error ----
  const fieldRefs = useRef<
    Partial<Record<keyof EventFormValues, HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null>>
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
    const focusOrder: Array<keyof EventFormValues> = [
      "tenantId",
      "name",
        "competencyLevel",
      "eventType",
      "eventSource",
      "shortDescription",
      "longDescription",
      "eventDate",
      "eventTime",
      "locationAddress",
      "locationCity",
      "details",
      "videoUrl",
      "creditsRequired",
      "cost",
      "thumbnailUrl",
      "promoted",
      "promotionPackageId",
      "published",
      "visibility",
    ];
    const first = focusOrder.find((field) => Boolean(errors[field]));
    if (!first) return;
    const el = fieldRefs.current[first];
    if (el) {
      el.focus({ preventScroll: true });
      el.scrollIntoView({ behavior: "smooth", block: "center" });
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
        {/* Header */}
        <div className={styles.modalHeader}>
          <h3 style={{ margin: 0 }}>{editing ? "Edit Event" : "Create Event"}</h3>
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

            <label className={styles.label} htmlFor="event-tenant">Tenants</label>
            <div
              id="event-tenant"
              className={`${styles.controlCard} ${errors.tenantId ? styles.inputError : ""}`}
            >
              <div className={styles.radioRow}>
                {activeTenants.map((t) => (
                  <label key={t.id} className={styles.radioPill}>
                    <input
                      type="checkbox"
                      checked={selectedTenantIdsWithPrimary.includes(t.tenantId)}
                      onChange={() => toggleTenantSelection(t.tenantId)}
                      disabled={busy}
                    />
                    <span>{t.tenantName}</span>
                  </label>
                ))}
              </div>
            </div>
            {errors.tenantId ? <p className={styles.error}>{errors.tenantId}</p> : null}
          </fieldset>

          <fieldset style={{ border: "1px solid #c6dcea", borderRadius: 12, padding: "14px 16px", marginBottom: 14 }}>
            <legend style={{ fontWeight: 700, padding: "0 6px" }}>Event</legend>

            <label className={styles.label} htmlFor="event-name">Event Name</label>
            <input
              id="event-name"
              ref={(el) => { fieldRefs.current.name = el; }}
              className={`${styles.input} ${errors.name ? styles.inputError : ""}`}
              value={value.name}
              onChange={(e) => onChange("name", e.target.value)}
              disabled={busy}
            />
            {errors.name ? <p className={styles.error}>{errors.name}</p> : null}

            <label className={styles.label} htmlFor="event-short-description">Short Description</label>
            <textarea
              id="event-short-description"
              ref={(el) => { fieldRefs.current.shortDescription = el; }}
              className={`${styles.input} ${errors.shortDescription ? styles.inputError : ""}`}
              value={value.shortDescription}
              onChange={(e) => onChange("shortDescription", e.target.value)}
              rows={3}
              disabled={busy}
            />
            {errors.shortDescription ? <p className={styles.error}>{errors.shortDescription}</p> : null}

            <label className={styles.label} htmlFor="event-long-description">Long Description</label>
            <textarea
              id="event-long-description"
              ref={(el) => { fieldRefs.current.longDescription = el; }}
              className={`${styles.input} ${errors.longDescription ? styles.inputError : ""}`}
              value={value.longDescription}
              onChange={(e) => onChange("longDescription", e.target.value)}
              rows={5}
              disabled={busy}
            />
            {errors.longDescription ? <p className={styles.error}>{errors.longDescription}</p> : null}
          </fieldset>

          <fieldset style={{ border: "1px solid #c6dcea", borderRadius: 12, padding: "14px 16px", marginBottom: 14 }}>
            <legend style={{ fontWeight: 700, padding: "0 6px" }}>Event Details</legend>

            <label className={styles.label} htmlFor="event-details">Details</label>
            <textarea
              id="event-details"
              ref={(el) => { fieldRefs.current.details = el; }}
              className={`${styles.input} ${errors.details ? styles.inputError : ""}`}
              value={value.details}
              onChange={(e) => onChange("details", e.target.value)}
              rows={4}
              disabled={busy}
            />
            {errors.details ? <p className={styles.error}>{errors.details}</p> : null}

            <label className={styles.label} htmlFor="event-visibility">Visibility</label>
            <select
              id="event-visibility"
              ref={(el) => {
                fieldRefs.current.visibility = el;
              }}
              className={styles.select}
              value={value.visibility}
              onChange={(e) => onChange("visibility", e.target.value as EventFormValues["visibility"])}
              disabled={busy || lockPlacement}
            >
              <option value="public">{EVENT_VISIBILITY_LABELS.public}</option>
              <option value="private">{EVENT_VISIBILITY_LABELS.private}</option>
            </select>
            {errors.visibility ? <p className={styles.error}>{errors.visibility}</p> : null}

            <div className={styles.actions}>
              <div style={{ flex: 1, minWidth: 180 }}>
                <label className={styles.label} htmlFor="event-category">Category</label>
                <select
                  id="event-category"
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
                <label className={styles.label} htmlFor="event-sub-category">Sub Category</label>
                <select
                  id="event-sub-category"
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
              <label className={styles.label} htmlFor="event-language">
                Language
              </label>
              <select
                id="event-language"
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
              <label className={styles.label} htmlFor="event-competency-level">
                Competency Level
              </label>
              <select
                id="event-competency-level"
                ref={(el) => { fieldRefs.current.competencyLevel = el; }}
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

            <label className={styles.label} htmlFor="event-thumbnail">Thumbnail</label>
            <input
              id="event-thumbnail"
              ref={(el) => { fieldRefs.current.thumbnailUrl = el; }}
              className={`${styles.input} ${errors.thumbnailUrl ? styles.inputError : ""}`}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => onThumbnailSelect(e.target.files?.[0] ?? null)}
              disabled={busy || uploadBusy}
            />
            <p className={styles.subtitle}>
              {thumbnailName
                ? `Selected: ${thumbnailName}`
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

            <label className={styles.label} htmlFor="event-video-url">Video / Meeting URL</label>
            <input
              id="event-video-url"
              ref={(el) => { fieldRefs.current.videoUrl = el; }}
              className={`${styles.input} ${errors.videoUrl ? styles.inputError : ""}`}
              value={value.videoUrl}
              onChange={(e) => onChange("videoUrl", e.target.value)}
              placeholder="https://"
              disabled={busy}
            />
            {errors.videoUrl ? <p className={styles.error}>{errors.videoUrl}</p> : null}

            <div className={styles.actions}>
              <div style={{ flex: 1, minWidth: 180 }}>
                <label className={styles.label} htmlFor="event-type">Event Type</label>
                <select
                  id="event-type"
                  ref={(el) => { fieldRefs.current.eventType = el; }}
                  className={styles.select}
                  value={value.eventType}
                  onChange={(e) => onChange("eventType", e.target.value as EventFormValues["eventType"])}
                  disabled={busy}
                >
                  {EVENT_TYPES.map((eventType) => (
                    <option key={eventType} value={eventType}>{EVENT_TYPE_LABELS[eventType]}</option>
                  ))}
                </select>
              </div>

              <div style={{ flex: 1, minWidth: 180 }}>
                <label className={styles.label} htmlFor="event-source">Event Source</label>
                <select
                  id="event-source"
                  ref={(el) => { fieldRefs.current.eventSource = el; }}
                  className={styles.select}
                  value={value.eventSource}
                  onChange={(e) => onChange("eventSource", e.target.value as EventFormValues["eventSource"])}
                  disabled={busy}
                >
                  {EVENT_SOURCES.map((eventSource) => (
                    <option key={eventSource} value={eventSource}>{EVENT_SOURCE_LABELS[eventSource]}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className={styles.actions}>
              <div style={{ flex: 1, minWidth: 160 }}>
                <label className={styles.label} htmlFor="event-date">Event Date</label>
                <input
                  id="event-date"
                  ref={(el) => { fieldRefs.current.eventDate = el; }}
                  className={`${styles.input} ${errors.eventDate ? styles.inputError : ""}`}
                  type="date"
                  value={value.eventDate}
                  onChange={(e) => onChange("eventDate", e.target.value)}
                  disabled={busy}
                />
                {errors.eventDate ? <p className={styles.error}>{errors.eventDate}</p> : null}
              </div>

              <div style={{ flex: 1, minWidth: 160 }}>
                <label className={styles.label} htmlFor="event-time">Event Time</label>
                <input
                  id="event-time"
                  ref={(el) => { fieldRefs.current.eventTime = el; }}
                  className={`${styles.input} ${errors.eventTime ? styles.inputError : ""}`}
                  type="time"
                  value={value.eventTime}
                  onChange={(e) => onChange("eventTime", e.target.value)}
                  disabled={busy}
                />
                {errors.eventTime ? <p className={styles.error}>{errors.eventTime}</p> : null}
              </div>
            </div>

            <div className={styles.actions}>
              <div style={{ flex: 2, minWidth: 220 }}>
                <label className={styles.label} htmlFor="event-location-address">Location Address</label>
                <input
                  id="event-location-address"
                  ref={(el) => { fieldRefs.current.locationAddress = el; }}
                  className={`${styles.input} ${errors.locationAddress ? styles.inputError : ""}`}
                  value={value.locationAddress}
                  onChange={(e) => onChange("locationAddress", e.target.value)}
                  placeholder="Venue address or online meeting location"
                  disabled={busy}
                />
                {errors.locationAddress ? <p className={styles.error}>{errors.locationAddress}</p> : null}
              </div>

              <div style={{ flex: 1, minWidth: 160 }}>
                <label className={styles.label} htmlFor="event-location-city">Location City</label>
                <input
                  id="event-location-city"
                  ref={(el) => { fieldRefs.current.locationCity = el; }}
                  className={`${styles.input} ${errors.locationCity ? styles.inputError : ""}`}
                  value={value.locationCity}
                  onChange={(e) => onChange("locationCity", e.target.value)}
                  placeholder="City"
                  disabled={busy}
                />
                {errors.locationCity ? <p className={styles.error}>{errors.locationCity}</p> : null}
              </div>
            </div>

            <div className={styles.actions}>
              <div style={{ flex: 1, minWidth: 180 }}>
                <label className={styles.label} htmlFor="event-credits">Credits Required</label>
                <input
                  id="event-credits"
                  ref={(el) => { fieldRefs.current.creditsRequired = el; }}
                  className={`${styles.input} ${errors.creditsRequired ? styles.inputError : ""}`}
                  value={value.creditsRequired}
                  onChange={(e) => onChange("creditsRequired", e.target.value)}
                  inputMode="numeric"
                  disabled={busy || lockPlacement}
                />
                {errors.creditsRequired ? <p className={styles.error}>{errors.creditsRequired}</p> : null}
              </div>

              <div style={{ flex: 1, minWidth: 180 }}>
                <label className={styles.label} htmlFor="event-cost">Cost</label>
                <input
                  id="event-cost"
                  ref={(el) => { fieldRefs.current.cost = el; }}
                  className={`${styles.input} ${errors.cost ? styles.inputError : ""}`}
                  value={value.cost}
                  onChange={(e) => onChange("cost", e.target.value)}
                  inputMode="decimal"
                  disabled={busy || lockPlacement}
                />
                {errors.cost ? <p className={styles.error}>{errors.cost}</p> : null}
              </div>
            </div>

          </fieldset>

          <fieldset style={{ border: "1px solid #c6dcea", borderRadius: 12, padding: "14px 16px", marginBottom: 14 }}>
            <legend style={{ fontWeight: 700, padding: "0 6px" }}>Publish</legend>

            <div className={styles.actions} style={{ alignItems: "center", marginBottom: 12 }}>
              <label className={styles.radioPill}>
                <input
                  type="checkbox"
                  ref={(el) => { fieldRefs.current.published = el; }}
                  checked={value.published}
                  onChange={(e) => {
                    const nextPublished = e.target.checked;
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
              <span className={styles.statusBadge}>{EVENT_STATUS_LABELS[value.status]}</span>
              {value.listingStatus === "requested" ? <span className={styles.statusBadge}>Under Review</span> : null}
            </div>

            {value.published && value.visibility === "public" ? (
              <>
                <label className={styles.label} htmlFor="event-listing-package">
                  Listing Package
                </label>
                <select
                  id="event-listing-package"
                  className={`${styles.select} ${errors.listingPackageId ? styles.inputError : ""}`}
                  value={value.listingPackageId}
                  onChange={(e) => onChange("listingPackageId", e.target.value)}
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
                  <p className={styles.subtitle}>No active Event listing packages found for this tenant.</p>
                ) : value.published ? (
                  <p className={styles.subtitle}>This event stays private to your workspace and does not need a listing package.</p>
                ) : null}
              </>
            ) : null}
          </fieldset>

          <fieldset disabled={lockPlacement} style={{ border: "1px solid #c6dcea", borderRadius: 12, padding: "14px 16px", marginBottom: 14 }}>
            <legend style={{ fontWeight: 700, padding: "0 6px" }}>Promotion</legend>

            <div className={styles.actions} style={{ alignItems: "center", marginBottom: 12 }}>
              <label className={styles.radioPill}>
                <input
                  type="checkbox"
                  ref={(el) => { fieldRefs.current.promoted = el; }}
                  checked={value.promoted}
                  onChange={async (e) => {
                    const isPromoted = e.target.checked;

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
                <label className={styles.label} htmlFor="event-promotion-package">
                  Promotion Package
                </label>
                <select
                  id="event-promotion-package"
                  ref={(el) => { fieldRefs.current.promotionPackageId = el; }}
                  className={`${styles.select} ${errors.promotionPackageId ? styles.inputError : ""}`}
                  value={value.promotionPackageId}
                  onChange={async (e) => {
                    const nextPackageId = e.target.value;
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
                  <p className={styles.subtitle}>No active Event promotion packages found for this tenant.</p>
                ) : null}
              </>
            ) : null}
          </fieldset>

          <div className={styles.emptyCard} style={{ marginBottom: 12 }}>
            <p className={styles.userMeta}>
              <strong>Publish</strong> makes this event visible in the tenant event catalog.
            </p>
            <p className={styles.userMeta}>
              <strong>Promote</strong> elevates a <em>published</em> event to the tenant landing page.
              Promotion does not replace publication — both must be true for landing-page placement.
            </p>
            <p className={styles.userMeta}>Promotion: {EVENT_PROMOTION_STATUS_LABELS[value.promotionStatus]}</p>
            <p className={styles.userMeta}>Listing: {EVENT_LISTING_STATUS_LABELS[value.listingStatus]}</p>
            <p className={styles.userMeta}>Ownership Scope: platform</p>
          </div>

          {errors.form ? <p className={styles.error}>{errors.form}</p> : null}
        </div>

        {/* Footer actions */}
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.ghostButton}
            onClick={onCancel}
            disabled={busy || uploadBusy}
          >
            Cancel
          </button>
          <button
            type="button"
            className={styles.button}
            onClick={onSave}
            disabled={busy || uploadBusy}
          >
            {busy || uploadBusy ? "Working…" : editing ? "Update" : "Create"}
          </button>
        </div>
      </section>
    </div>
  );
}
