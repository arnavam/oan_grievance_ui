"use client";

import { useState, useRef, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { fetchResponseTemplates } from '../../api/grievanceApi';
import type {
  GrievanceActionPayload,
  GrievanceAvailableAction,
  ResponseTemplateItem,
} from '../../types';
import { composeResponseBody, splitResponseParts } from '@/lib/responseBody';
import { SupportingDocumentsField } from './SupportingDocumentsField';
import {
  FileText,
  AlertCircle,
  ChevronDown,
  EyeOff,
  Send,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import { CharacterCounter } from '@/components/ui/CharacterCounter';
import { VoiceRecorder } from '@/components/voice/VoiceRecorder';
import { useUploadLimits } from '@/lib/useUploadLimits';
import { ACTION_TAKEN_MAX_LENGTH, RESPONSE_TEXT_MAX_LENGTH } from '@/lib/validation/lengthLimits';
import { useText } from '@/i18n/useText';

interface DropdownOption {
  value: string;
  label: string;
}

const ACTION_TAKEN_REQUIRED = new Set(['Resolve', 'Partially Resolve', 'Resolved']);

const AnimatedDropdown = ({
  label,
  options,
  placeholder,
  required,
  disabled,
  value,
  onChange,
}: {
  label: string;
  options: DropdownOption[];
  placeholder: string;
  required?: boolean;
  disabled?: boolean;
  value: string;
  onChange: (val: string) => void;
}) => {
  const tx = useText();
  const selected = options.find((opt) => opt.value === value);

  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <div className="relative flex flex-col flex-1" ref={dropdownRef}>
      <label className="block text-sm font-bold text-gray-700 mb-1.5">
        {label} {required && <span className="text-red-500">*</span>}
      </label>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setIsOpen(!isOpen)}
        className="w-full border rounded-lg px-3 py-2.5 text-sm flex justify-between items-center transition-colors focus:outline-none focus:ring-1 focus:ring-emerald-500 border-gray-300 bg-white disabled:bg-gray-50 disabled:cursor-not-allowed"
      >
        <span className={`truncate ${selected ? 'text-gray-900' : 'text-gray-400'}`}>
          {tx(selected?.label || placeholder)}
        </span>
        <ChevronDown
          className={`h-4 w-4 text-gray-400 transition-transform duration-300 ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      <div
        className={`absolute top-[72px] left-0 w-full bg-white border border-gray-200 rounded-lg shadow-lg z-20 overflow-hidden transition-all duration-300 origin-top transform ${
          isOpen ? 'scale-y-100 opacity-100' : 'scale-y-0 opacity-0 pointer-events-none'
        }`}
      >
        <div className="max-h-48 overflow-y-auto">
          {options.map((opt) => (
            <button
              type="button"
              key={opt.value}
              onClick={() => {
                onChange(opt.value);
                setIsOpen(false);
              }}
              className={`w-full text-left px-3 py-2 text-sm hover:bg-emerald-50 transition-colors border-b border-gray-50 last:border-0 ${
                value === opt.value ? 'bg-emerald-50 text-emerald-700 font-medium' : 'text-gray-700'
              }`}
            >
              {tx(opt.label)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

interface ResponseFormProps {
  ticketNumber: string;
  /** Whether the viewer may respond to this case; false renders nothing. */
  canManageCase: boolean;
  /** Off in the submitter view, which does not show internal notes. */
  showInternalNotes?: boolean;
  /**
   * The case's `available_actions`, each carrying the response types mapped
   * onto it. Comes with the timeline, so it follows the case's state.
   */
  actions: GrievanceAvailableAction[];
  /** True until the timeline (and so the action list) has loaded. */
  isLoadingActions: boolean;
  onExecuteAction?: (payload: GrievanceActionPayload, files?: File[]) => Promise<unknown>;
  onAddNote?: (note: string, isInternal: boolean) => Promise<unknown>;
  /** Shows the supporting-documents picker and the voice recorder; the files travel with the action request. */
  acceptsFiles?: boolean;
  isSubmitting?: boolean;
  isTerminal?: boolean;
  caseStatus?: string;
}

export function ResponseForm({
  ticketNumber,
  canManageCase,
  showInternalNotes = true,
  actions,
  isLoadingActions,
  onExecuteAction,
  onAddNote,
  acceptsFiles,
  isSubmitting: isExecuting = false,
  isTerminal = false,
  caseStatus,
}: ResponseFormProps) {
  const tx = useText();
  const tUi = useTranslations();
  const t = useTranslations('responseForm');
  const tDocs = useTranslations('supportingDocuments');
  const limits = useUploadLimits();
  const [files, setFiles] = useState<File[]>([]);
  // One recording per response, sent as an MP3 next to the documents. It adds to the written response, never replaces it.
  const [voiceResponse, setVoiceResponse] = useState<File | null>(null);
  const isSubmitting = isExecuting;
  const [activeTab, setActiveTab] = useState<'response' | 'internal'>('response');

  const [action, setAction] = useState('');
  const [template, setTemplate] = useState('');
  // What the picked template wrote into the two boxes, to tell it from text the officer has since typed.
  const templateFill = useRef<{ actionTaken: string; resolutionSummary: string } | null>(null);
  const [actionTaken, setActionTaken] = useState('');
  const [resolutionSummary, setResolutionSummary] = useState('');
  const [internalNotesResponse, setInternalNotesResponse] = useState('');

  const [internalNoteTab, setInternalNoteTab] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Tagged with the action it was fetched for, so loading state is
  // derived (no synchronous setState in the effect) and stale responses are ignored.
  const [templates, setTemplates] = useState<{
    action: string;
    items: ResponseTemplateItem[];
  } | null>(null);

  // The case can move on (here or from another tab) while something is
  // picked; an action or type no longer offered is treated as no selection.
  const selectedAction = actions.find((item) => item.action === action) ?? null;

  useEffect(() => {
    if (!canManageCase || !action) return;
    const controller = new AbortController();
    fetchResponseTemplates(ticketNumber, action, { signal: controller.signal })
      .then((data) => setTemplates({ action: action, items: data?.items ?? [] }))
      .catch(() => {
        if (!controller.signal.aborted) setTemplates({ action: action, items: [] });
      });
    return () => controller.abort();
  }, [ticketNumber, action, canManageCase]);

  const actionOptions = actions.map((item) => ({ value: item.action, label: item.label }));

  const templateItems = selectedAction && templates?.action === selectedAction.action ? templates.items : [];
  const isLoadingTemplates = selectedAction !== null && templates?.action !== selectedAction.action;
  const templateOptions = templateItems.map((item) => ({
    value: item.template,
    label: item.title,
  }));

  const handleActionChange = (value: string) => {
    if (value === action) return;
    setAction(value);
    setTemplate('');
    // Text still exactly as the previous type's template wrote it does not belong to the new type; text the officer
    // typed or edited is theirs and stays.
    const fill = templateFill.current;
    if (fill && actionTaken === fill.actionTaken && resolutionSummary === fill.resolutionSummary) {
      setActionTaken('');
      setResolutionSummary('');
    }
    templateFill.current = null;
  };

  // A template is authored in the same two parts the officer fills, and the
  // service returns them split. One not written in two parts fills the
  // summary, since the summary is what the submitter reads.
  const handleTemplateChange = (value: string) => {
    const selected = templateItems.find((item) => item.template === value);
    if (!selected) return;
    const parts = selected.reason_parts ?? splitResponseParts(selected.reason);
    const filledActionTaken = (parts.action_taken || '').slice(0, ACTION_TAKEN_MAX_LENGTH);
    const filledSummary = (parts.resolution_summary || selected.reason).slice(0, RESPONSE_TEXT_MAX_LENGTH);
    templateFill.current = { actionTaken: filledActionTaken, resolutionSummary: filledSummary };
    setTemplate(value);
    setActionTaken(filledActionTaken);
    setResolutionSummary(filledSummary);
  };

  const getErrorMessage = (err: unknown, fallback: string) =>
    err instanceof Error && err.message ? err.message : fallback;

  const switchTab = (tab: 'response' | 'internal') => {
    setActiveTab(tab);
    setSubmitError(null);
    setSubmitSuccess(null);
  };

  let actionPlaceholder = t('selectAction');
  if (isLoadingActions) actionPlaceholder = t('loadingActions');
  else if (actionOptions.length === 0) actionPlaceholder = t('noActions');

  let templatePlaceholder = t('selectTemplate');
  if (!selectedAction) templatePlaceholder = t('selectActionFirst');
  else if (isLoadingTemplates) templatePlaceholder = t('loadingTemplates');
  else if (templateOptions.length === 0) templatePlaceholder = t('noTemplates');

  // Same rule as the response-template editor: only resolving actions carry a separate
  // "action taken" part; for the rest the resolution summary alone is the response.
  const requiresActionTaken = selectedAction !== null && ACTION_TAKEN_REQUIRED.has(selectedAction.action);
  const isResponseValid =
    selectedAction !== null &&
    (!requiresActionTaken || actionTaken.trim() !== '') &&
    resolutionSummary.trim() !== '';
  const isInternalValid = internalNoteTab.trim() !== '';

  // The documents picked here and the recording share the limit on one response. The files already on the case do
  // not count: a status change has an allowance of its own. A recording already staged can still be replaced (it
  // swaps itself), so only a new one is blocked when the response is full.
  const voiceBlockedByLimit = voiceResponse === null && files.length >= limits.maxFiles;
  const voiceLimitNote = t('voice.uploadLimit', { max: limits.maxFiles });
  const documentSlots = Math.max(0, limits.maxFiles - (voiceResponse ? 1 : 0));

  if (!canManageCase) return null;

  // The backend offers actions only to the officer the case is assigned to (or
  // their supervisor), so a viewer with none has no response to give here.
  if (!isLoadingActions && !isTerminal && actions.length === 0) return null;

  if (isTerminal) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 flex flex-col gap-2">
        <div className="flex items-center gap-2 text-base font-bold text-gray-900">
          <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" aria-hidden="true" />
          <span>{t('caseTerminalTitle', { status: caseStatus || 'Closed' })}</span>
        </div>
        <p className="text-sm text-gray-600">
          {t('caseTerminalMessage', { status: caseStatus ? caseStatus.toLowerCase() : 'closed' })}
        </p>
      </div>
    );
  }

  const handleSubmitResponse = async () => {
    if (!isResponseValid || !selectedAction || !onExecuteAction) return;
    setSubmitError(null);
    setSubmitSuccess(null);

    try {
      // Sent as two parts composed under standard headings as the reason.
      await onExecuteAction({
        action: selectedAction.action,
        template: template || null,
        reason: composeResponseBody({ actionTaken, resolutionSummary }),
        internal_notes: internalNotesResponse.trim() || null,
      }, voiceResponse ? [...files, voiceResponse] : files);
      // A failed submit keeps the documents and the recording, so the officer can retry without recording again.
      setFiles([]);
      setVoiceResponse(null);
      setAction('');
      setTemplate('');
      setActionTaken('');
      setResolutionSummary('');
      setInternalNotesResponse('');
      setSubmitSuccess(t('responseSubmitted', { type: selectedAction.label }));
      setTimeout(() => setSubmitSuccess(null), 4000);
    } catch (err) {
      setSubmitError(getErrorMessage(err, 'Failed to post response'));
    }
  };

  const handleSubmitInternalNote = async () => {
    if (!isInternalValid || !onAddNote) return;
    setSubmitError(null);
    setSubmitSuccess(null);

    try {
      await onAddNote(internalNoteTab.trim(), true);
      setInternalNoteTab('');
      setSubmitSuccess('Internal note added successfully');
      setTimeout(() => setSubmitSuccess(null), 4000);
    } catch (err) {
      setSubmitError(getErrorMessage(err, 'Failed to add internal note'));
    }
  };

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden flex flex-col flex-1">
      <div className="flex border-b border-gray-200">
        <button
          type="button"
          onClick={() => switchTab('response')}
          className={`flex-1 py-4 px-6 text-sm font-bold flex items-center justify-center gap-2 transition-colors ${
            activeTab === 'response'
              ? 'text-emerald-700 bg-emerald-50/50 border-b-2 border-emerald-500'
              : 'text-gray-500 hover:bg-gray-50'
          }`}
        >
          <FileText className="h-4 w-4" /> {tUi("caseDetailPanel.departmentResponse")}
        </button>
        {showInternalNotes ? (
          <button
            type="button"
            onClick={() => switchTab('internal')}
            className={`flex-1 py-4 px-6 text-sm font-bold flex items-center justify-center gap-2 transition-colors ${
              activeTab === 'internal'
                ? 'text-emerald-700 bg-emerald-50/50 border-b-2 border-emerald-500'
                : 'text-gray-500 hover:bg-gray-50'
            }`}
          >
            <AlertCircle className="h-4 w-4" /> {tUi("caseDetailPanel.internalNote")}
          </button>
        ) : null}
      </div>

      <div className="p-6 flex flex-col gap-5 flex-1">
        {submitSuccess && (
          <div className="flex items-center gap-2 p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm rounded-lg font-medium">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>{submitSuccess}</span>
          </div>
        )}

        {submitError && (
          <div className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 text-red-800 text-sm rounded-lg font-medium">
            <AlertCircle className="h-4 w-4 text-red-600 shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        {activeTab === 'response' ? (
          <>
            <div className="flex gap-4 z-50">
              <AnimatedDropdown
                label={tUi("caseDetailPanel.responseType")}
                placeholder={actionPlaceholder}
                options={actionOptions}
                required
                disabled={isLoadingActions || actionOptions.length === 0}
                value={selectedAction ? action : ''}
                onChange={handleActionChange}
              />
              <AnimatedDropdown
                label={tUi("caseDetailPanel.responseTemplate")}
                placeholder={templatePlaceholder}
                options={templateOptions}
                disabled={isLoadingTemplates || templateOptions.length === 0}
                value={template}
                onChange={handleTemplateChange}
              />
            </div>
            <div className="z-10 relative">
              <label htmlFor="response-action-taken" className="block text-sm font-bold text-gray-700 mb-1.5">
                {tx('Action Taken')}{requiresActionTaken && <span className="text-red-500"> *</span>}
              </label>
              <textarea
                id="response-action-taken"
                rows={3}
                maxLength={ACTION_TAKEN_MAX_LENGTH}
                aria-describedby="response-action-taken-count"
                value={actionTaken}
                onChange={(e) => setActionTaken(e.target.value)}
                placeholder={tUi("caseDetailPanel.describeTheSpecificActionTaken")}
                className="w-full border border-gray-300 rounded-lg px-3 py-3 text-sm text-gray-900 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 bg-white resize-none"
              ></textarea>
              <CharacterCounter id="response-action-taken-count" count={actionTaken.length} max={ACTION_TAKEN_MAX_LENGTH} className="mt-1 text-right" />
            </div>
            <div className="z-10 relative">
              <label htmlFor="response-summary" className="block text-sm font-bold text-gray-700 mb-1.5">
                {tUi("caseDetailPanel.resolutionSummary")} <span className="text-red-500">*</span>
              </label>
              <textarea
                id="response-summary"
                rows={3}
                value={resolutionSummary}
                maxLength={RESPONSE_TEXT_MAX_LENGTH}
                aria-describedby="response-summary-count"
                onChange={(e) => setResolutionSummary(e.target.value)}
                placeholder={tUi("caseDetailPanel.summarizeTheOutcomeForThe")}
                className="w-full border border-gray-300 rounded-lg px-3 py-3 text-sm text-gray-900 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 bg-white resize-none"
              ></textarea>
              <CharacterCounter id="response-summary-count" count={resolutionSummary.length} max={RESPONSE_TEXT_MAX_LENGTH} className="mt-1 text-right" />
            </div>
            {acceptsFiles && (
              <VoiceRecorder
                callout={t('voice.callout')}
                hint={t('voice.hint')}
                recordLabel={t('voice.record')}
                fileNamePrefix="voice-response"
                recording={voiceResponse}
                onRecorded={(file) => {
                  setVoiceResponse(file);
                  setSubmitError(null);
                }}
                onRemove={() => setVoiceResponse(null)}
                disabled={voiceBlockedByLimit || isSubmitting}
                disabledReason={voiceBlockedByLimit ? voiceLimitNote : undefined}
              />
            )}
            {acceptsFiles && voiceBlockedByLimit && (
              <p className="-mt-3 text-xs text-gray-500">{voiceLimitNote}</p>
            )}
            {acceptsFiles && (
              <SupportingDocumentsField
                files={files}
                onChange={(next) => {
                  setFiles(next);
                  setSubmitError(null);
                }}
                onRejected={() => setSubmitError(tDocs('rejected', { max: Math.floor(limits.maxFileBytes / (1024 * 1024)) }))}
                disabled={isSubmitting}
                maxFiles={documentSlots}
              />
            )}
            {showInternalNotes ? (
              <div className="z-10 relative">
                <label htmlFor="response-internal-notes" className="block text-sm font-bold text-[#203628] mb-1.5 flex items-center gap-1.5">
                  <EyeOff className="h-4 w-4 text-gray-500" /> {tx('Internal Notes')}{' '}
                  <span className="text-gray-400 font-normal">{tx('(not visible to submitter)')}</span>
                </label>
                <textarea
                  id="response-internal-notes"
                  rows={3}
                  value={internalNotesResponse}
                  maxLength={RESPONSE_TEXT_MAX_LENGTH}
                  aria-describedby="response-internal-count"
                  onChange={(e) => setInternalNotesResponse(e.target.value)}
                  placeholder={tUi("caseDetailPanel.processGapsFollowUpActions")}
                  className="w-full border border-gray-300 rounded-lg px-3 py-3 text-sm text-gray-900 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 bg-[#fff] resize-none"
                ></textarea>
                <CharacterCounter id="response-internal-count" count={internalNotesResponse.length} max={RESPONSE_TEXT_MAX_LENGTH} className="mt-1 text-right" />
              </div>
            ) : null}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                disabled={!isResponseValid || isSubmitting}
                onClick={handleSubmitResponse}
                className={`flex items-center gap-2 px-5 py-2.5 text-white font-bold rounded-lg transition-all shadow-sm text-sm ${
                  isResponseValid && !isSubmitting
                    ? 'bg-[#1ca848] hover:bg-[#1a9c42] cursor-pointer transform hover:scale-[1.02]'
                    : 'bg-[#66C38A] opacity-60 cursor-not-allowed'
                }`}
              >
                {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {isSubmitting ? tx('Submitting…') : tx('Submit Response')}
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-col flex-1">
            <label htmlFor="internal-note" className="block text-sm font-bold text-[#203628] mb-1.5 flex items-center gap-1.5">
              <EyeOff className="h-4 w-4 text-gray-500" />
              <span>{tUi("caseDetailPanel.internalNotes")}</span>
              <span className="text-gray-400 font-normal">{tx('(not visible to submitter)')}</span>
            </label>
            <textarea
              id="internal-note"
              rows={4}
              value={internalNoteTab}
              maxLength={RESPONSE_TEXT_MAX_LENGTH}
              aria-describedby="internal-note-count"
              onChange={(e) => setInternalNoteTab(e.target.value)}
              placeholder={tUi("caseDetailPanel.addAnInternalCaseNote")}
              className="w-full border border-gray-300 rounded-lg px-3 py-3 text-sm text-gray-900 focus:outline-none focus:border-[#EFA771] focus:ring-1 focus:ring-[#EFA771] bg-[#fff] resize-none"
            ></textarea>
            <CharacterCounter id="internal-note-count" count={internalNoteTab.length} max={RESPONSE_TEXT_MAX_LENGTH} className="mt-1 text-right" />

            <div className="flex justify-end pt-4">
              <button
                type="button"
                disabled={!isInternalValid || isSubmitting}
                onClick={handleSubmitInternalNote}
                className={`flex items-center gap-2 px-5 py-2.5 text-white font-bold rounded-lg transition-all shadow-sm text-sm ${
                  isInternalValid && !isSubmitting
                    ? 'bg-[#ECA974] hover:bg-[#DE9D68] cursor-pointer transform hover:scale-[1.02]'
                    : 'bg-[#ECA974] opacity-60 cursor-not-allowed'
                }`}
              >
                {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {isSubmitting ? tx('Adding…') : tx('Add Note')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
