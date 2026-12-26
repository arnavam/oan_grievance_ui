"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { FileText, Info, ArrowRight, ArrowLeft, Eye, Trash2, X, Loader2, AlertTriangle } from "lucide-react";
import { isVoiceRecordingSupported } from "@/lib/voiceRecording";
import { ErrorAlert } from "@/components/ui/ErrorAlert";
import { FileDropzone, FileRow } from "@/components/ui/FileDropzone";
import { errorIdFor, FieldError, INVALID_INPUT_STYLES } from "@/components/ui/FieldError";
import { CharacterCounter } from "@/components/ui/CharacterCounter";
import { MIN_DESCRIPTION_LENGTH } from "@/lib/validation/fieldRules";
import { DESCRIPTION_MAX_LENGTH, DESIRED_OUTCOME_MAX_LENGTH } from "@/lib/validation/lengthLimits";
import { focusFirstError, useFieldErrors, type FieldErrors } from "@/lib/validation/useFieldErrors";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import {
  fetchSubmitterOptionsThunk,
  selectGrievanceTypeOptions,
  selectServiceCategoryOptions,
  toAreaRef,
  useAreas,
  type AdministrativeArea,
  type AreaRef,
} from "@/features/metadata";
import { AnimatedSelect } from "@/components/submitter-identity/SI-Dropdown";
import {
  screenAttachments,
  splitIdenticalFiles,
  WIZARD_ATTACHMENT_EXTENSIONS,
  WIZARD_ATTACHMENT_MIME_TYPES,
  type WizardAttachment,
} from "@/lib/attachments";
import { useUploadLimits } from "@/lib/useUploadLimits";
import { VoiceRecorder } from "@/components/voice/VoiceRecorder";
import { ServiceProviderCombobox } from "./ServiceProviderCombobox";
import type { ServiceProviderRef } from "../api/serviceProviderApi";
import {
  FARMER_LOCKED_CATEGORY,
  FARMER_LOCKED_LOCATION,
  getDescriptionError,
  getDetailsErrors,
  type DetailsField,
} from "../wizardSteps";
import { randomUuid } from "@/lib/randomUuid";
import { useText } from '@/i18n/useText';

function isPdf(item: WizardAttachment): boolean {
  return item.file?.type === "application/pdf" || /\.pdf$/i.test(item.fileName);
}

function isAudio(item: WizardAttachment): boolean {
  return Boolean(item.file?.type.startsWith("audio/")) || /\.(mp3|wav|ogg|m4a)$/i.test(item.fileName);
}

function areaOptions(areas: AdministrativeArea[]): Array<{ value: string; label: string }> {
  return areas.map((a) => ({ value: a.area_id, label: a.area_name }));
}

function findAreaRef(areas: AdministrativeArea[], id: string): AreaRef | null {
  const area = areas.find((a) => a.area_id === id);
  return area ? toAreaRef(area) : null;
}

const subscribeNever = () => () => {};

interface GrievanceDetailsCardProps {
  onNext: () => void;
  onBack: () => void;
  /** One-page filing (an individual farmer): no Back / Continue, no step badge; the page validates through `validateRef` and files from its own button. */
  singlePage?: boolean;
  validateRef?: React.MutableRefObject<(() => boolean) | null>;
  serviceCategory: string;
  setServiceCategory: (value: string) => void;
  grievanceType: string;
  setGrievanceType: (value: string) => void;
  region: AreaRef | null;
  setRegion: (value: AreaRef | null) => void;
  zone: AreaRef | null;
  setZone: (value: AreaRef | null) => void;
  woreda: AreaRef | null;
  setWoreda: (value: AreaRef | null) => void;
  kebele: AreaRef | null;
  setKebele: (value: AreaRef | null) => void;
  description: string;
  setDescription: (value: string) => void;
  /** What the submitter would like done about it — optional. Sent as `desired_outcome`. */
  desiredOutcome: string;
  setDesiredOutcome: (value: string) => void;
  /** The store, cooperative, bank or market the grievance is about — optional. Chosen from the directory; its ID is sent as `associated_service_provider`. */
  serviceProvider: ServiceProviderRef | null;
  setServiceProvider: (value: ServiceProviderRef | null) => void;
  /** An individual farmer: the case is filed under "Other", so category and type are read-only and not required. */
  isFarmer?: boolean;
  /** The location came from the account's own profile, so the location fields are read-only and not required. */
  locationLocked?: boolean;
  // The staged attachment list — owned by page.tsx, not local state here, so
  // it survives this component unmounting on every Step 1<->2 navigation and
  // so Step 3's review card can see it too. The files upload only once the
  // grievance is filed.
  attachments: WizardAttachment[];
  setAttachments: (updater: WizardAttachment[] | ((prev: WizardAttachment[]) => WizardAttachment[])) => void;
}

/** Where "focus the first invalid field" looks, in form order. */
const DETAILS_FIELD_ORDER: ReadonlyArray<{ key: DetailsField; id: string }> = [
  { key: "serviceCategory", id: "service-category" },
  { key: "grievanceType", id: "grievance-type" },
  { key: "region", id: "grievance-region" },
  { key: "zone", id: "grievance-zone" },
  { key: "woreda", id: "grievance-woreda" },
  { key: "description", id: "grievance-description" },
];

export function GrievanceDetailsCard({
  onNext,
  onBack,
  singlePage = false,
  validateRef,
  serviceCategory,
  setServiceCategory,
  grievanceType,
  setGrievanceType,
  region,
  setRegion,
  zone,
  setZone,
  woreda,
  setWoreda,
  kebele,
  setKebele,
  description,
  setDescription,
  desiredOutcome,
  setDesiredOutcome,
  serviceProvider,
  setServiceProvider,
  isFarmer = false,
  locationLocked = false,
  attachments,
  setAttachments,
}: GrievanceDetailsCardProps) {
  const tx = useText();
  const t = useTranslations("submitGrievance.detailsStep");
  const tSubmit = useTranslations("submitGrievance");
  const tRoot = useTranslations();
  const tDocs = useTranslations("supportingDocuments");
  const tWizard = useTranslations("submitGrievance.wizard");
  const tRootWizard = useTranslations();
  const tVoice = useTranslations("submitGrievance.voice");
  const dispatch = useAppDispatch();
  const dynamicServiceCategories = useAppSelector(selectServiceCategoryOptions);
  const dynamicGrievanceTypes = useAppSelector((state) =>
    selectGrievanceTypeOptions(state, serviceCategory)
  );
  // A voice recording is filed under the catch-all "Other" category and type, which routes to manual triage.
  const otherCategory = dynamicServiceCategories.find((o) => o.label.toLowerCase() === "other")?.value;
  const otherTypes = useAppSelector((state) => selectGrievanceTypeOptions(state, otherCategory ?? ""));
  const metadataStatus = useAppSelector((state) => state.metadata.submitterOptionsStatus);

  const regions = useAreas({ level: "Region" });
  const zones = useAreas({ level: "Zone", parents: region ? [region.id] : [] });
  const woredas = useAreas({ level: "Woreda", parents: zone ? [zone.id] : [] });
  const kebeles = useAreas({ level: "Kebele", parents: woreda ? [woreda.id] : [] });

  useEffect(() => {
    if (metadataStatus === "idle") {
      void dispatch(fetchSubmitterOptionsThunk());
    }
  }, [dispatch, metadataStatus]);

  const voiceNote = attachments.find((a) => a.kind === "voice") ?? null;
  const hasVoiceNote = voiceNote !== null;

  // Which attachment's preview modal is open, if any — null when closed.
  const [previewItem, setPreviewItem] = useState<WizardAttachment | null>(null);
  // `error` is for problems that aren't tied to one field (too many files
  // picked at once, a whole-batch upload failure). A missing or malformed
  // field is shown under that field instead — see `fieldErrors`; a single
  // file's own upload/scan problem is shown on that file's row instead — see
  // `attachmentStatusIndicator`.
  const [error, setError] = useState<string | null>(null);
  // The attachment-count note is kept apart from the rejected-file notes: freeing a slot makes it stale, but says
  // nothing about a file that was refused for its type or size.
  const [limitNote, setLimitNote] = useState<string | null>(null);
  const limits = useUploadLimits();
  const maxMb = Math.floor(limits.maxFileBytes / (1024 * 1024));
  const fieldErrors = useFieldErrors<DetailsField>();
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Generates an object URL for previewing the selected attachment from its
  // in-memory File.
  /* eslint-disable react-hooks/set-state-in-effect -- the preview URL is created from the picked file and released on cleanup */
  useEffect(() => {
    if (!previewItem) {
      setPreviewUrl(null);
      setPreviewLoading(false);
      setPreviewError(null);
      return;
    }

    let activeUrl: string | null = null;

    setPreviewLoading(true);
    setPreviewError(null);

    const url = URL.createObjectURL(previewItem.file);
    activeUrl = url;
    setPreviewUrl(url);
    setPreviewLoading(false);

    return () => {
      if (activeUrl) {
        URL.revokeObjectURL(activeUrl);
      }
    };
  }, [previewItem]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // The message for the description field, or null if it's fine. Also used
  // as the user types into a field that is already showing one.
  const detailsMessages = {
    required: t("fieldRequired"),
    descriptionTooShort: (count: number) => t("descriptionTooShort", { min: MIN_DESCRIPTION_LENGTH, count }),
  };
  const descriptionErrorFor = (value: string): string | null =>
    hasVoiceNote ? null : getDescriptionError(value, detailsMessages);

  // One-page filing is by voice, but only where the browser can record: elsewhere the typed description is the
  // way to describe the grievance, so it stays shown and required (the server snapshot is false, as in VoiceRecorder).
  const voiceSupported = useSyncExternalStore(subscribeNever, isVoiceRecordingSupported, () => false);
  const voiceOnly = singlePage && voiceSupported;

  const validate = (): boolean => {
    const errors: FieldErrors<DetailsField> = getDetailsErrors(
      { serviceCategory, grievanceType, region, zone, woreda, description },
      detailsMessages,
      hasVoiceNote,
      [...(isFarmer ? FARMER_LOCKED_CATEGORY : []), ...(locationLocked || singlePage ? FARMER_LOCKED_LOCATION : [])]
    );

    // By voice the recording is the grievance, so it is what is required (no typed text).
    if (voiceOnly && !hasVoiceNote) errors.description = t("voiceRequired");
    fieldErrors.setAll(errors);
    if (Object.keys(errors).length > 0) {
      setError(null);
      focusFirstError(DETAILS_FIELD_ORDER, errors);
      return false;
    }
    setError(null);
    return true;
  };
  const handleNext = () => {
    if (validate()) onNext();
  };
  // The page reads the latest closure when it files, so the errors it shows are the current ones.
  useEffect(() => {
    if (!validateRef) return;
    validateRef.current = validate;
    return () => {
      validateRef.current = null;
    };
  });

  const handleFiles = async (picked: File[]) => {
    if (picked.length === 0) return;

    // The backend refuses a file by type or size only after the ticket exists, so refuse it here, by name.
    const { accepted, wrongType, tooLarge } = screenAttachments(picked, WIZARD_ATTACHMENT_MIME_TYPES, limits.maxFileBytes);
    const { unique: files, repeats } = await splitIdenticalFiles(attachments.map((item) => item.file), accepted);
    const rejectedNotes = [
      wrongType.length > 0 ? t("fileWrongType", { names: wrongType.map((f) => f.name).join(", ") }) : null,
      tooLarge.length > 0
        ? t("fileTooLarge", { names: tooLarge.map((f) => f.name).join(", "), max: maxMb })
        : null,
      ...repeats.map((r) => tDocs("identical", r)),
    ].filter(Boolean);
    if (files.length === 0) {
      setError(rejectedNotes.join(" "));
      return;
    }

    // The backend takes at most limits.maxFiles files with a submission — trim a
    // bulk selection that would blow past it rather than sending it and
    // letting the whole batch 400 after submit.
    const remainingSlots = limits.maxFiles - attachments.length;
    if (remainingSlots <= 0) {
      setLimitNote(tx('You can attach up to {max} files per grievance. Remove one before adding another.', { max: limits.maxFiles }));
      return;
    }
    let total = attachments.reduce((sum, item) => sum + item.file.size, 0);
    const filesToStage = files.slice(0, remainingSlots).filter((file) => {
      if (total + file.size > limits.maxTotalBytes) return false;
      total += file.size;
      return true;
    });
    const slotNote =
      files.length > filesToStage.length
        ? tSubmit('onlyMoreAdded', { count: filesToStage.length, max: limits.maxFiles })
        : null;
    setError(rejectedNotes.join(" ") || null);
    setLimitNote(slotNote);

    setAttachments((prev) => [
      ...prev,
      ...filesToStage.map((file) => ({ key: randomUuid(), file, fileName: file.name })),
    ]);
  };

  // The case is at its attachment limit once the non-voice files fill it; a replacement recording swaps the old
  // one out, so only a first recording is blocked.
  const otherAttachmentCount = attachments.filter((item) => item.kind !== "voice").length;
  const voiceBlockedByLimit = !hasVoiceNote && otherAttachmentCount >= limits.maxFiles;

  // Whether the category/type now showing are the "Other" a recording filled in (not picked by the submitter), so
  // deleting the recording can take them back out again. Cleared as soon as the submitter picks either field.
  const filledByVoice = useRef(false);
  // Set when a recording is made with no category chosen: "Other" is filled in as soon as the options it comes from
  // have loaded (a recording can finish before they do), then this is cleared. Picking a category clears it too.
  const wantsOtherFill = useRef(false);
  const otherType = otherTypes.find((o) => o.label.toLowerCase() === "other")?.value;

  // A farmer's grievance is always filed under the catch-all "Other" category and type, which routes to manual triage.
  useEffect(() => {
    if (!isFarmer || !otherCategory || !otherType) return;
    if (serviceCategory !== otherCategory) setServiceCategory(otherCategory);
    if (grievanceType !== otherType) setGrievanceType(otherType);
  }, [isFarmer, otherCategory, otherType, serviceCategory, grievanceType, setServiceCategory, setGrievanceType]);

  const fillOther = () => {
    if (!otherCategory || !otherType) return;
    wantsOtherFill.current = false;
    filledByVoice.current = true;
    setServiceCategory(otherCategory);
    setGrievanceType(otherType);
    fieldErrors.setError("serviceCategory", null);
    fieldErrors.setError("grievanceType", null);
  };

  /* eslint-disable react-hooks/exhaustive-deps -- reacts to the options arriving; fillOther only reads them */
  useEffect(() => {
    if (!wantsOtherFill.current) return;
    // A category chosen while the options were loading is the submitter's, so it is kept.
    if (serviceCategory) {
      wantsOtherFill.current = false;
      return;
    }
    fillOther();
  }, [otherCategory, otherType]);
  /* eslint-enable react-hooks/exhaustive-deps */

  // The submitter picked a category or type themselves: it is theirs now, so neither a late "Other" fill nor
  // deleting the recording may replace it.
  const markChosenBySubmitter = () => {
    filledByVoice.current = false;
    wantsOtherFill.current = false;
  };

  const handleVoiceRecorded = (file: File) => {
    if (voiceBlockedByLimit) {
      setLimitNote(tVoice("attachmentLimit", { max: limits.maxFiles }));
      return;
    }
    setError(null);
    setLimitNote(null);
    setAttachments((prev) => [
      ...prev.filter((item) => item.kind !== "voice"),
      { key: randomUuid(), file, fileName: file.name, kind: "voice" },
    ]);
    fieldErrors.setError("description", null);

    // A recording with no category chosen is filed under the catch-all "Other", which routes to manual triage.
    // A category the submitter already chose is kept (with no type yet, the type is still required as usual).
    // A farmer's case is locked to "Other" by the effect above, so it needs nothing here.
    if (isFarmer || serviceCategory) return;
    wantsOtherFill.current = true;
    fillOther();
  };

  const handleRemoveVoice = () => {
    // The limit note describes the count before this removal.
    setLimitNote(null);
    setAttachments((prev) => prev.filter((item) => item.kind !== "voice"));
    // Take back the "Other" we filled in; a category or type the submitter picked stays.
    if (filledByVoice.current && serviceCategory === otherCategory) {
      setServiceCategory("");
      setGrievanceType("");
    }
    filledByVoice.current = false;
    wantsOtherFill.current = false;
  };

  const handleRemoveAttachment = (key: string) => (e: React.MouseEvent) => {
    e.stopPropagation();
    // A recording is removed the same way wherever the delete is clicked, so the category it filled in goes too.
    if (attachments.find((item) => item.key === key)?.kind === "voice") {
      handleRemoveVoice();
      return;
    }
    // Freed slots make the "only N more" / "max reached" note stale, so drop it (and only it).
    setLimitNote(null);
    setAttachments((prev) => prev.filter((item) => item.key !== key));
  };

  // The recording has its own player under the description; this list is for the supporting documents.
  const documentAttachments = attachments.filter((item) => item.kind !== "voice");

  return (
    <>
      <div className="bg-white rounded-xl border border-[#F1F3F4] shadow-[0px_4px_6px_-1px_rgba(0,0,0,0.05),0px_2px_4px_-1px_rgba(0,0,0,0.03)] hover:-translate-y-1 hover:shadow-lg transition-all duration-300 ">
        {/* Card Header */}
        <div className="p-6 pb-4 border-b border-gray-200 flex items-start justify-between">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-[#078930]/10 flex items-center justify-center border border-[#078930]/20 flex-shrink-0">
              <FileText className="w-6 h-6 text-[#0b8535]" />
            </div>
            <div>
              <h3 className="text-[17px] font-bold text-gray-900">{t("title")}</h3>
              <p className="text-sm text-gray-500 mt-0">{tWizard("subtitle")}</p>
            </div>
          </div>
          {!singlePage && (
          <div className="flex-shrink-0">
            <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-green-50 text-[#0b8535] border border-green-200">
              {tWizard("stepOf", { step: 2, total: 3 })}
            </span>
          </div>
          )}
        </div>

        {/* Card Body - Form Fields */}
        <div className="p-6 pb-8 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Service Category */}
            <div>
              <label htmlFor="service-category" className="block text-sm font-semibold text-gray-800 mb-2">
                {tRoot("common.serviceCategory")} {!isFarmer && <span className="text-red-500">*</span>}
              </label>
              <AnimatedSelect
                id="service-category"
                options={dynamicServiceCategories}
                placeholder={tRoot("userManagement.add.categoryPlaceholder")}
                disabled={isFarmer}
                clearable={!isFarmer}
                value={serviceCategory}
                onChange={(cat) => {
                  markChosenBySubmitter();
                  setServiceCategory(cat);
                  setGrievanceType("");
                  fieldErrors.setError("serviceCategory", null);
                }}
                invalid={!!fieldErrors.errors.serviceCategory}
                describedBy={fieldErrors.errors.serviceCategory ? errorIdFor("service-category") : undefined}
              />
              {fieldErrors.errors.serviceCategory && (
                <FieldError id={errorIdFor("service-category")}>{fieldErrors.errors.serviceCategory}</FieldError>
              )}
            </div>

            {/* Grievance Type */}
            <div>
              <label htmlFor="grievance-type" className="block text-sm font-semibold text-gray-800 mb-2">
                {tRoot("caseDetail.grievanceType")} {!isFarmer && <span className="text-red-500">*</span>}
              </label>
              <AnimatedSelect
                id="grievance-type"
                options={dynamicGrievanceTypes}
                placeholder={serviceCategory ? t("selectGrievanceType") : t("selectCategoryFirst")}
                disabled={isFarmer || !serviceCategory}
                clearable={!isFarmer}
                value={grievanceType}
                onChange={(type) => {
                  markChosenBySubmitter();
                  setGrievanceType(type);
                  fieldErrors.setError("grievanceType", null);
                }}
                invalid={!!fieldErrors.errors.grievanceType}
                describedBy={fieldErrors.errors.grievanceType ? errorIdFor("grievance-type") : undefined}
              />
              {fieldErrors.errors.grievanceType && (
                <FieldError id={errorIdFor("grievance-type")}>{fieldErrors.errors.grievanceType}</FieldError>
              )}
            </div>

            {/* One-page filing never asks for the place: the farmer's profile supplies it, or the backend answers. */}
            {!singlePage && (<>
            {/* Region */}
            <div>
              <label htmlFor="grievance-region" className="block text-sm font-semibold text-gray-800 mb-2">
                {tRoot("organisation.fields.region.label")} {!locationLocked && <span className="text-red-500">*</span>}
              </label>
              <AnimatedSelect
                id="grievance-region"
                options={areaOptions(regions.areas)}
                placeholder={regions.isLoading ? t("loadingRegions") : t("selectRegion")}
                disabled={locationLocked}
                clearable={!locationLocked}
                value={region?.id ?? ""}
                onChange={(id) => {
                  setRegion(findAreaRef(regions.areas, id));
                  setZone(null);
                  setWoreda(null);
                  setKebele(null);
                  fieldErrors.setError("region", null);
                }}
                invalid={!!fieldErrors.errors.region}
                describedBy={fieldErrors.errors.region ? errorIdFor("grievance-region") : undefined}
              />
              {fieldErrors.errors.region && (
                <FieldError id={errorIdFor("grievance-region")}>{fieldErrors.errors.region}</FieldError>
              )}
            </div>

            {/* Zone / Sub-city */}
            <div>
              <label htmlFor="grievance-zone" className="block text-sm font-semibold text-gray-800 mb-2">
                {tRoot("organisation.fields.zone.label")} {!locationLocked && <span className="text-red-500">*</span>}
              </label>
              <AnimatedSelect
                id="grievance-zone"
                options={areaOptions(zones.areas)}
                placeholder={
                  !region
                    ? tRoot("organisation.areas.selectRegionFirst")
                    : zones.isLoading
                    ? t("loadingZones")
                    : zones.areas.length === 0
                    ? t("noZones")
                    : tRoot("organisation.fields.zone.placeholder")
                }
                value={zone?.id ?? ""}
                onChange={(id) => {
                  setZone(findAreaRef(zones.areas, id));
                  setWoreda(null);
                  setKebele(null);
                  fieldErrors.setError("zone", null);
                }}
                disabled={locationLocked || !region || zones.isLoading}
                clearable={!locationLocked}
                invalid={!!fieldErrors.errors.zone}
                describedBy={fieldErrors.errors.zone ? errorIdFor("grievance-zone") : undefined}
              />
              {fieldErrors.errors.zone && (
                <FieldError id={errorIdFor("grievance-zone")}>{fieldErrors.errors.zone}</FieldError>
              )}
            </div>

            {/* Woreda */}
            <div>
              <label htmlFor="grievance-woreda" className="block text-sm font-semibold text-gray-800 mb-2">
                {tRoot("organisation.fields.woreda.label")} {!locationLocked && <span className="text-red-500">*</span>}
              </label>
              <AnimatedSelect
                id="grievance-woreda"
                options={areaOptions(woredas.areas)}
                placeholder={
                  !zone
                    ? tRoot("organisation.areas.selectZoneFirst")
                    : woredas.isLoading
                    ? t("loadingWoredas")
                    : woredas.areas.length === 0
                    ? t("noWoredas")
                    : tRoot("organisation.fields.woreda.placeholder")
                }
                value={woreda?.id ?? ""}
                onChange={(id) => {
                  setWoreda(findAreaRef(woredas.areas, id));
                  setKebele(null);
                  fieldErrors.setError("woreda", null);
                }}
                disabled={locationLocked || !zone || woredas.isLoading}
                clearable={!locationLocked}
                invalid={!!fieldErrors.errors.woreda}
                describedBy={fieldErrors.errors.woreda ? errorIdFor("grievance-woreda") : undefined}
              />
              {fieldErrors.errors.woreda && (
                <FieldError id={errorIdFor("grievance-woreda")}>{fieldErrors.errors.woreda}</FieldError>
              )}
            </div>

            {/* Kebele / Village */}
            <div>
              <label htmlFor="grievance-kebele" className="block text-sm font-semibold text-gray-800 mb-2">
                {tRoot("organisation.fields.kebele.label")}
              </label>
              <AnimatedSelect
                id="grievance-kebele"
                options={areaOptions(kebeles.areas)}
                placeholder={
                  !woreda
                    ? tRoot("organisation.areas.selectWoredaFirst")
                    : kebeles.isLoading
                    ? t("loadingKebeles")
                    : kebeles.areas.length === 0
                    ? t("noKebeles")
                    : tRoot("organisation.fields.kebele.placeholder")
                }
                value={kebele?.id ?? ""}
                onChange={(id) => setKebele(findAreaRef(kebeles.areas, id))}
                disabled={locationLocked || !woreda || kebeles.isLoading}
                clearable={!locationLocked}
              />
            </div>
            </>)}
          </div>

          {!singlePage && (<>
          {/* Service Provider / Branch / Office Name */}
          <div>
            <label htmlFor="grievance-service-provider" className="block text-sm font-semibold text-gray-800 mb-2">
              {t("serviceProviderLabel")}
            </label>
            <ServiceProviderCombobox id="grievance-service-provider" value={serviceProvider} onChange={setServiceProvider} />
          </div>
          </>)}

          {/* Description */}
          <div>
            <label htmlFor="grievance-description" className="block text-sm font-semibold text-gray-800">
              {voiceOnly ? t("voiceOnlyLabel") : t("descriptionLabel")} {(voiceOnly || !hasVoiceNote) && <span className="text-red-500">*</span>}
            </label>
            <p id="grievance-description-help" className="mt-0.5 mb-2 text-[13px] text-gray-500">
              {voiceOnly ? t("voiceOnlyHelp") : t("descriptionHelp")}
            </p>
            <VoiceRecorder
              callout={tVoice("callout")}
              hint={tVoice("hint")}
              fileNamePrefix="voice-grievance"
              recording={voiceNote?.file ?? null}
              onRecorded={handleVoiceRecorded}
              onRemove={handleRemoveVoice}
              disabled={voiceBlockedByLimit}
              disabledReason={tVoice("attachmentLimit", { max: limits.maxFiles })}
            >
              {voiceOnly ? null : (<>
                <textarea
                  id="grievance-description"
                  rows={4}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    // Re-check as they type while it's showing an error, so it clears the moment it's long enough.
                    if (fieldErrors.errors.description) {
                      fieldErrors.setError("description", descriptionErrorFor(e.target.value));
                    }
                  }}
                  onBlur={() => fieldErrors.setError("description", descriptionErrorFor(description))}
                  aria-invalid={fieldErrors.errors.description ? true : undefined}
                  maxLength={DESCRIPTION_MAX_LENGTH}
                  aria-describedby={
                    [fieldErrors.errors.description ? errorIdFor("grievance-description") : null, "grievance-description-help", "grievance-description-count"]
                      .filter(Boolean)
                      .join(" ")
                  }
                  placeholder={t("descriptionPlaceholder")}
                  className={`w-full bg-white border border-gray-300 text-gray-900 py-3 px-4 rounded-lg focus:outline-none focus:border-[#0b8535] focus:ring-2 focus:ring-[#0b8535]/20 transition-all shadow-sm text-sm resize-y ${INVALID_INPUT_STYLES}`}
                />
                <CharacterCounter
                  id="grievance-description-count"
                  count={description.length}
                  max={DESCRIPTION_MAX_LENGTH}
                  className="mt-1 text-right"
                />
              </>)}
            </VoiceRecorder>
            {fieldErrors.errors.description && (
              <FieldError id={errorIdFor("grievance-description")}>{fieldErrors.errors.description}</FieldError>
            )}
          </div>

          {/* Desired Outcome */}
          {!singlePage && (<div>
            <label htmlFor="grievance-desired-outcome" className="flex items-center gap-2 text-sm font-semibold text-gray-800">
              {t("desiredOutcomeLabel")}
              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-500">{t("optional")}</span>
            </label>
            <p id="grievance-desired-outcome-help" className="mt-0.5 mb-2 text-[13px] text-gray-500">
              {t("desiredOutcomeHelp")}
            </p>
            <textarea
              id="grievance-desired-outcome"
              rows={3}
              value={desiredOutcome}
              onChange={(e) => setDesiredOutcome(e.target.value)}
              maxLength={DESIRED_OUTCOME_MAX_LENGTH}
              aria-describedby="grievance-desired-outcome-help grievance-desired-outcome-count"
              placeholder={t("desiredOutcomePlaceholder")}
              className="w-full bg-white border border-gray-300 text-gray-900 py-3 px-4 rounded-lg focus:outline-none focus:border-[#0b8535] focus:ring-2 focus:ring-[#0b8535]/20 transition-all shadow-sm text-sm resize-y"
            />
            <CharacterCounter
              id="grievance-desired-outcome-count"
              count={desiredOutcome.length}
              max={DESIRED_OUTCOME_MAX_LENGTH}
              className="mt-1 text-right"
            />
          </div>)}

          {/* Supporting Documents / Evidence */}
          <div>
            <FileDropzone
              label={
                <span className="text-sm font-semibold text-gray-800">
                  {t("evidenceLabel")}{" "}
                  {attachments.length > 0 && `(${attachments.length}/${limits.maxFiles})`}
                </span>
              }
              prompt={tDocs.rich("prompt", {
                strong: (chunks) => <span className="font-bold text-emerald-700">{chunks}</span>,
              })}
              hint={t("documentsHint", { max: limits.maxFiles, size: maxMb })}
              inputLabel={tDocs("label")}
              accept={WIZARD_ATTACHMENT_EXTENSIONS}
              disabled={attachments.length >= limits.maxFiles}
              onFiles={handleFiles}
            >
              {documentAttachments.length > 0 && (
                <ul className="mt-4 flex flex-col gap-3">
                  {documentAttachments.map((item) => (
                    <FileRow
                      key={item.key}
                      name={item.fileName}
                      detail={<span className="text-gray-500">{t("uploadOnSubmit")}</span>}
                      actions={
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewItem(item);
                            }}
                            aria-label={tx('Preview {name}', { name: item.fileName })}
                            className="p-2.5 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Eye className="w-5 h-5 text-blue-500" />
                          </button>
                          <button
                            onClick={handleRemoveAttachment(item.key)}
                            aria-label={tx('Remove {name}', { name: item.fileName })}
                            className="p-2.5 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Trash2 className="w-5 h-5 text-red-500" />
                          </button>
                        </div>
                      }
                    />
                  ))}
                </ul>
              )}
            </FileDropzone>
          </div>
        </div>

        {/* Card Footer */}
        <div className="bg-[#F3F4F8]/50 p-4 border-t border-[#E5E7EB] rounded-b-xl">
          {(error || limitNote) && (
            <ErrorAlert id="grievance-details-error" className="mb-4">
              {[error, limitNote].filter(Boolean).join(" ")}
            </ErrorAlert>
          )}
          <div className="flex items-center justify-between">
            <div className="flex items-center text-sm text-gray-600">
              {!singlePage && (<button
                onClick={onBack}
                className="flex items-center gap-2 px-5 py-3 mr-4 bg-white border border-gray-300 text-gray-700 rounded-lg text-sm font-semibold hover:bg-gray-50 transition-colors shadow-sm focus:outline-none focus:ring-2 focus:ring-gray-200"
              >
                <ArrowLeft className="w-4 h-4 text-gray-600" />
                {tRootWizard("organisation.actions.back")}
              </button>)}
              <Info className="w-4 h-4 text-blue-600 mr-1.5" />
              <span>{tWizard.rich("requiredNote", { star: () => <span className="text-red-500">*</span> })}</span>
            </div>
            {!singlePage && (<div className="flex items-center gap-3">
              <button
                onClick={handleNext}
                className="flex items-center gap-2 px-5 py-3 bg-[#16A34A] text-white rounded-lg text-sm font-bold hover:bg-[#10883c] transition-colors shadow-sm focus:outline-none focus:ring-2 focus:ring-[#0b8535]/50 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {tWizard("saveContinue")}
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>)}
          </div>
        </div>
      </div>

      {/* Attachment Preview Modal */}
      {previewItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="preview-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
        >
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            {/* Modal Header */}
            <div className="flex items-center justify-between p-4 border-b border-gray-100">
              <h3 id="preview-modal-title" className="text-lg font-bold text-gray-900 truncate pr-4">
                {previewItem.fileName}
              </h3>
              <button
                type="button"
                aria-label={t("closePreview")}
                onClick={(e) => {
                  e.stopPropagation();
                  setPreviewItem(null);
                }}
                className="p-2 rounded-full hover:bg-gray-100 transition-colors"
              >
                <X className="w-5 h-5 text-gray-500" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-4 bg-gray-50/50 flex justify-center items-center overflow-auto max-h-[75vh]">
              {previewLoading ? (
                <div className="py-16 flex flex-col items-center justify-center text-gray-500">
                  <Loader2 className="w-10 h-10 text-[#16A34A] animate-spin mb-3" />
                  <p className="text-sm font-medium">{t("loadingPreview")}</p>
                </div>
              ) : previewError ? (
                <div className="py-12 flex flex-col items-center justify-center text-red-600">
                  <AlertTriangle className="w-12 h-12 mb-3 text-red-500" />
                  <p className="text-sm font-semibold">{previewError}</p>
                </div>
              ) : previewUrl ? (
                isPdf(previewItem) ? (
                  <iframe
                    src={previewUrl}
                    title={previewItem.fileName}
                    className="w-full h-[65vh] rounded-lg border border-gray-200 shadow-sm"
                  />
                ) : isAudio(previewItem) ? (
                  <div className="py-8 w-full flex flex-col items-center justify-center">
                    <audio controls src={previewUrl} className="w-full max-w-md">
                      {t("noAudio")}
                    </audio>
                  </div>
                ) : (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={previewUrl}
                    alt={previewItem.fileName}
                    className="max-w-full max-h-[70vh] object-contain rounded-lg shadow-sm border border-gray-200"
                  />
                )
              ) : (
                <div className="py-12 flex flex-col items-center justify-center text-gray-500">
                  <FileText className="w-16 h-16 text-gray-300 mb-4" />
                  <p className="text-sm font-medium">{t("noPreview")}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
