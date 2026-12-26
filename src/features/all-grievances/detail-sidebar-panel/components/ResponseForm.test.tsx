// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../../../../messages/en.json';
import { fetchResponseTemplates } from '../../api/grievanceApi';
import { ResponseForm } from './ResponseForm';

vi.mock('../../api/grievanceApi', () => ({
  fetchResponseTemplates: vi.fn().mockResolvedValue({ items: [] }),
}));

// The real recorder runs against a fake microphone; only the MP3 encoding (covered in voiceRecording.test.ts) is stubbed.
const { voice } = vi.hoisted(() => ({ voice: { supported: true, count: 0 } }));
vi.mock('@/lib/voiceRecording', () => ({
  isVoiceRecordingSupported: () => voice.supported,
  MAX_VOICE_SECONDS: 300,
  encodeMp3: async (_blob: Blob, fileName: string) => {
    voice.count += 1;
    return new File([`take-${voice.count}`], fileName.replace(/\d+\.mp3$/, `${voice.count}.mp3`), { type: 'audio/mpeg' });
  },
}));

class FakeMediaRecorder {
  state = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.onstop?.();
  }
}

function installFakeMicrophone() {
  voice.supported = true;
  voice.count = 0;
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  // jsdom has no object URLs; the recorder's playback needs one.
  Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:take'), revokeObjectURL: vi.fn() });
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) },
    configurable: true,
  });
}

async function recordVoiceResponse(buttonName: RegExp = /^Record voice response$|^Record again$/) {
  fireEvent.click(screen.getByRole('button', { name: buttonName }));
  fireEvent.click(await screen.findByRole('button', { name: 'Stop recording' }));
  await screen.findByRole('button', { name: 'Remove voice recording' });
}

const ACTIONS = [
  {
    action: 'Submit Response',
    label: 'Submit Response',
    requires_reason: true,
  },
  { action: 'Reject', label: 'Reject', requires_reason: true },
];

function renderForm(
  onExecuteAction = vi.fn().mockResolvedValue({}),
  acceptsFiles?: boolean
) {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ResponseForm
        ticketNumber="3001002A0"
        canManageCase
        actions={ACTIONS}
        isLoadingActions={false}
        onExecuteAction={onExecuteAction}
        onAddNote={vi.fn().mockResolvedValue({})}
        acceptsFiles={acceptsFiles}
      />
    </NextIntlClientProvider>
  );
  return { onExecuteAction };
}

function fillAndSubmit() {
  fireEvent.change(screen.getByPlaceholderText(/specific action taken/), { target: { value: 'Checked records.' } });
  fireEvent.change(screen.getByPlaceholderText(/Summarize the outcome/), { target: { value: 'Duplicate of 3001001A0.' } });
  clickSubmit();
}

/** "Submit Response" is both an action option and the form's button; the button comes last. */
function clickSubmit() {
  fireEvent.click(screen.getAllByRole('button', { name: /^Submit Response$/ }).at(-1)!);
}

describe('ResponseForm', () => {
  afterEach(cleanup);

  it('sends an action without response types', () => {
    const { onExecuteAction } = renderForm();

    fireEvent.click(screen.getByRole('button', { name: /Select Action/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    fillAndSubmit();

    expect(onExecuteAction).toHaveBeenCalledWith(
      {
        action: 'Reject',
        template: null,
        reason: 'Action taken:\nChecked records.\n\nResolution summary:\nDuplicate of 3001001A0.',
        internal_notes: null,
      },
      []
    );
  });

  it('sends another action', () => {
    const { onExecuteAction } = renderForm();

    fireEvent.click(screen.getByRole('button', { name: /Select Action/i }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Submit Response' })[0]!);
    fillAndSubmit();

    expect(onExecuteAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'Submit Response' }),
      []
    );
  });

  it('uploads supporting documents along with sending the response', async () => {
    const onExecuteAction = vi.fn().mockResolvedValue({});
    renderForm(onExecuteAction, true);
    const file = new File(['x'], 'site_visit.jpg', { type: 'image/jpeg' });

    fireEvent.click(screen.getByRole('button', { name: /Select Action/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    fireEvent.change(screen.getByLabelText('Supporting Documents'), { target: { files: [file] } });
    await screen.findByText('site_visit.jpg');
    fillAndSubmit();

    await waitFor(() => expect(onExecuteAction).toHaveBeenCalled());
    expect(onExecuteAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'Reject' }),
      [file]
    );
  });

  it('displays error when executing response action fails', async () => {
    const onExecuteAction = vi.fn().mockRejectedValue(new Error('Action failed'));
    renderForm(onExecuteAction, true);

    fireEvent.click(screen.getByRole('button', { name: /Select Action/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    fireEvent.change(screen.getByLabelText('Supporting Documents'), {
      target: { files: [new File(['x'], 'memo.pdf', { type: 'application/pdf' })] },
    });
    fillAndSubmit();

    expect(await screen.findByText('Action failed')).toBeInTheDocument();
  });

  it('renders a terminal notice instead of the form when isTerminal is true', () => {
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <ResponseForm
          ticketNumber="3001002A0"
          canManageCase
          actions={ACTIONS}
          isLoadingActions={false}
          isTerminal={true}
          caseStatus="Closed"
        />
      </NextIntlClientProvider>
    );

    expect(screen.getByText('Case Closed')).toBeInTheDocument();
    expect(screen.getByText(/This grievance is closed\. No further responses can be submitted\./i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Select Action/i })).not.toBeInTheDocument();
  });
});

describe('ResponseForm — changing the response type', () => {
  afterEach(cleanup);

  // The Response Type dropdown is the first button of the form; its options follow it.
  const pickAction = (label: string) => {
    const trigger = screen.getAllByRole('button').find((b) => b.getAttribute('type') === 'button' && b.className.includes('justify-between'))!;
    fireEvent.click(trigger);
    // 'Submit Response' is also the form's button (last in the page), so take the first match: the option.
    fireEvent.click(screen.getAllByRole('button', { name: label })[0]!);
  };

  it('keeps text the officer typed by hand', () => {
    renderForm();
    pickAction('Submit Response');
    fireEvent.change(screen.getByPlaceholderText(/Summarize the outcome/), { target: { value: 'My own wording for the submitter.' } });

    pickAction('Reject');

    expect(screen.getByPlaceholderText(/Summarize the outcome/)).toHaveValue('My own wording for the submitter.');
  });

  it('clears the text a template wrote, since it was written for the previous type', async () => {
    vi.mocked(fetchResponseTemplates).mockResolvedValueOnce({
      items: [{ template: 'TPL-1', title: 'Standard reply', action: 'Submit Response', reason: 'Not eligible under the programme rules.' }],
    } as never);
    renderForm();
    pickAction('Submit Response');
    // The Template dropdown is the form's second one, enabled once the case's templates have loaded.
    const templateTrigger = () => screen.getAllByRole('button').filter((b) => b.className.includes('justify-between'))[1]!;
    await waitFor(() => expect(templateTrigger()).toBeEnabled());
    fireEvent.click(templateTrigger());
    fireEvent.click(screen.getByRole('button', { name: 'Standard reply' }));
    expect(screen.getByPlaceholderText(/Summarize the outcome/)).toHaveValue('Not eligible under the programme rules.');

    pickAction('Reject');

    expect(screen.getByPlaceholderText(/Summarize the outcome/)).toHaveValue('');
  });
});

describe('ResponseForm — voice response', () => {
  beforeEach(installFakeMicrophone);
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const pickReject = () => {
    fireEvent.click(screen.getByRole('button', { name: /Select Action/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
  };
  const sentFiles = (onExecuteAction: ReturnType<typeof vi.fn>) => onExecuteAction.mock.calls.at(-1)?.[1] as File[];

  it('sends the recording as an MP3 with the response and the documents', async () => {
    const { onExecuteAction } = renderForm(vi.fn().mockResolvedValue({}), true);
    const doc = new File(['x'], 'site_visit.jpg', { type: 'image/jpeg' });
    pickReject();
    fireEvent.change(screen.getByLabelText('Supporting Documents'), { target: { files: [doc] } });

    await recordVoiceResponse();
    fillAndSubmit();

    await waitFor(() => expect(onExecuteAction).toHaveBeenCalled());
    const files = sentFiles(onExecuteAction);
    expect(files).toHaveLength(2);
    expect(files[0]).toBe(doc);
    expect(files[1]!.type).toBe('audio/mpeg');
    expect(files[1]!.name).toMatch(/^voice-response-\d+\.mp3$/);
    // Cleared after a successful submit.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove voice recording' })).not.toBeInTheDocument());
  });

  it('sends only the latest take after recording again', async () => {
    const { onExecuteAction } = renderForm(vi.fn().mockResolvedValue({}), true);
    pickReject();

    await recordVoiceResponse();
    expect(screen.getByLabelText('Your voice recording')).toBeInTheDocument();
    await recordVoiceResponse(/^Record again$/);
    fillAndSubmit();

    await waitFor(() => expect(onExecuteAction).toHaveBeenCalled());
    const files = sentFiles(onExecuteAction);
    expect(files).toHaveLength(1);
    expect(files[0]!.name).toBe('voice-response-2.mp3');
  });

  it('sends no recording once it was deleted', async () => {
    const { onExecuteAction } = renderForm(vi.fn().mockResolvedValue({}), true);
    pickReject();

    await recordVoiceResponse();
    fireEvent.click(screen.getByRole('button', { name: 'Remove voice recording' }));
    fillAndSubmit();

    await waitFor(() => expect(onExecuteAction).toHaveBeenCalled());
    expect(sentFiles(onExecuteAction)).toEqual([]);
  });

  it('keeps the recording when the submit fails, so it can be retried', async () => {
    renderForm(vi.fn().mockRejectedValue(new Error('Action failed')), true);
    pickReject();

    await recordVoiceResponse();
    fillAndSubmit();

    expect(await screen.findByText('Action failed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove voice recording' })).toBeInTheDocument();
  });

  it('cannot be submitted with a recording alone: the written fields stay required', async () => {
    const { onExecuteAction } = renderForm(vi.fn().mockResolvedValue({}), true);
    pickReject();

    await recordVoiceResponse();
    fireEvent.change(screen.getByPlaceholderText(/specific action taken/), { target: { value: 'Checked records.' } });

    const submit = screen.getAllByRole('button', { name: /^Submit Response$/ }).at(-1)!;
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
    expect(onExecuteAction).not.toHaveBeenCalled();
  });

  it('counts the documents picked here towards the limit on one response', async () => {
    renderForm(vi.fn().mockResolvedValue({}), true);
    expect(screen.getByRole('button', { name: 'Record voice response' })).toBeEnabled();

    fireEvent.change(screen.getByLabelText('Supporting Documents'), {
      target: {
        files: Array.from({ length: 5 }, (_, i) => new File([`memo${i}`], `memo${i}.pdf`, { type: 'application/pdf' })),
      },
    });

    await waitFor(() => expect(screen.getByRole('button', { name: 'Record voice response' })).toBeDisabled());
  });

  it('explains, and still allows a written response, where the browser cannot record', async () => {
    voice.supported = false;
    const { onExecuteAction } = renderForm(vi.fn().mockResolvedValue({}), true);
    pickReject();

    expect(screen.queryByRole('button', { name: 'Record voice response' })).not.toBeInTheDocument();
    expect(screen.getByText('Voice recording is not supported in this browser.')).toBeInTheDocument();
    fillAndSubmit();

    await waitFor(() => expect(onExecuteAction).toHaveBeenCalled());
    expect(sentFiles(onExecuteAction)).toEqual([]);
  });

  it('has no recorder on the Internal Note tab', () => {
    renderForm(vi.fn().mockResolvedValue({}), true);
    expect(screen.getByRole('button', { name: 'Record voice response' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Internal Note/ }));

    expect(screen.queryByRole('button', { name: 'Record voice response' })).not.toBeInTheDocument();
    expect(screen.queryByText('Add a voice response?')).not.toBeInTheDocument();
  });
});
