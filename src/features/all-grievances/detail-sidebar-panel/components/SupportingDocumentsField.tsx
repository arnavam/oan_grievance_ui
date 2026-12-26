"use client";

import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { X } from "lucide-react";
import { FileDropzone, FileRow } from "@/components/ui/FileDropzone";

import { useUploadLimits } from "@/lib/useUploadLimits";
import {
  ACCEPTED_ATTACHMENT_MIME_TYPES,
  ACCEPTED_ATTACHMENT_EXTENSIONS,
  splitIdenticalFiles,
} from "@/lib/attachments";

export interface SupportingDocumentsFieldProps {
  files: File[];
  onChange: (files: File[]) => void;
  /** Called when a pick or drop included files that were skipped for type, size, or slot limits. */
  onRejected: () => void;
  disabled?: boolean;
  maxFiles?: number;
}

/**
 * Documents attached to a case action, shared by the officer response form
 * and the submitter's action panel. Only holds the picked files; the form
 * that owns it uploads them on submit.
 */
export function SupportingDocumentsField({
  files,
  onChange,
  onRejected,
  disabled,
  maxFiles: maxFilesProp,
}: SupportingDocumentsFieldProps) {
  const t = useTranslations("supportingDocuments");
  const format = useFormatter();
  const limits = useUploadLimits();
  const maxFiles = maxFilesProp ?? limits.maxFiles;
  const maxMb = Math.floor(limits.maxFileBytes / (1024 * 1024));
  const [repeatNote, setRepeatNote] = useState<string | null>(null);

  const addFiles = async (picked: File[]) => {
    const remainingSlots = Math.max(0, maxFiles - files.length);
    const valid = picked.filter(
      (f) => (ACCEPTED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(f.type) && f.size <= limits.maxFileBytes
    );
    const { unique, repeats } = await splitIdenticalFiles(files, valid);
    setRepeatNote(repeats.map((r) => t("identical", r)).join(" ") || null);
    let total = files.reduce((sum, f) => sum + f.size, 0);
    const toAdd = unique.slice(0, remainingSlots).filter((f) => {
      if (total + f.size > limits.maxTotalBytes) return false;
      total += f.size;
      return true;
    });

    if (toAdd.length > 0) {
      onChange([...files, ...toAdd]);
    }

    // Trigger rejection feedback if files were filtered out or capped by available slots.
    if (valid.length < picked.length || toAdd.length < unique.length) {
      onRejected();
    }
  };

  const formatSize = (bytes: number) =>
    bytes >= 1024 * 1024
      ? format.number(bytes / (1024 * 1024), { style: "unit", unit: "megabyte", maximumFractionDigits: 1 })
      : format.number(Math.max(1, Math.round(bytes / 1024)), { style: "unit", unit: "kilobyte" });

  const isFull = files.length >= maxFiles;

  return (
    <FileDropzone
      label={t("label")}
      prompt={t.rich("prompt", {
        strong: (chunks) => <span className="font-bold text-emerald-700">{chunks}</span>,
      })}
      hint={t("hint", { max: maxMb })}
      inputLabel={t("label")}
      accept={ACCEPTED_ATTACHMENT_EXTENSIONS}
      disabled={disabled || isFull}
      onFiles={addFiles}
    >
      {repeatNote && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {repeatNote}
        </p>
      )}
      {files.length > 0 && (
        <ul className="mt-4 flex flex-col gap-3">
          {files.map((file, index) => (
            <FileRow
              key={`${file.name}-${file.size}-${index}`}
              name={file.name}
              detail={formatSize(file.size)}
              actions={
                <button
                  type="button"
                  onClick={() => {
                    setRepeatNote(null);
                    onChange(files.filter((f) => f !== file));
                  }}
                  aria-label={t("remove", { name: file.name })}
                  disabled={disabled}
                  className="rounded p-1 text-gray-400 hover:text-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              }
            />
          ))}
        </ul>
      )}
    </FileDropzone>
  );
}
