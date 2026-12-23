import { useState } from 'react';
import { putBlob } from '@/core/storage/blobStore';
import { parseResumeText, applyParsedResume, mergeExtractedResume } from '@/core/parser/resume';
import { sendTypedToBackground } from '@/core/messages';
import type { StoredDoc } from '@/core/profile.schema';
import { Section, TextArea, Button, type SectionProps } from '../components/ui';

export function DocumentsSection({ draft, setDraft }: SectionProps) {
  const docs = draft.documents;
  const [resumeText, setResumeText] = useState('');
  const [pdfMsg, setPdfMsg] = useState('');

  const addResume = async (file: File | undefined) => {
    if (!file) return;
    const blobId = await putBlob(file);
    const id = crypto.randomUUID();
    const doc: StoredDoc = { id, blobId, filename: file.name, createdAt: Date.now() };
    setDraft((d) => {
      const resumes = [...d.documents.resumes, doc];
      const defaultResumeId = d.documents.defaultResumeId ?? id; // first upload becomes default
      return { ...d, documents: { ...d.documents, resumes, defaultResumeId } };
    });
    // PDF extraction for profile seeding
    const looksPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!looksPdf) return;
    setPdfMsg('Reading PDF…');
    try {
      const { extractPdfText } = await import('@/core/parser/pdf');
      const text = await extractPdfText(file);
      if (text) {
        setResumeText(text);

        setPdfMsg(
          'PDF text is ready below. Review it and apply only the details you want to import.',
        );
      } else {
        setPdfMsg('No selectable text found (the PDF may be a scan/image).');
      }
    } catch {
      setPdfMsg('Could not read this PDF.');
    }
  };

  const removeResume = async (doc: StoredDoc) => {
    setDraft((d) => {
      const resumes = d.documents.resumes.filter((r) => r.id !== doc.id);
      const defaultResumeId =
        d.documents.defaultResumeId === doc.id ? resumes[0]?.id : d.documents.defaultResumeId;
      return { ...d, documents: { ...d.documents, resumes, defaultResumeId } };
    });
  };

  const setDefaultResume = (id: string) => {
    setDraft((d) => ({ ...d, documents: { ...d.documents, defaultResumeId: id } }));
  };

  const addCoverLetter = async (file: File | undefined) => {
    if (!file) return;
    const blobId = await putBlob(file);
    const id = crypto.randomUUID();
    const doc: StoredDoc = { id, blobId, filename: file.name, createdAt: Date.now() };
    setDraft((d) => {
      const coverLetters = [...d.documents.coverLetters, doc];
      const defaultCoverLetterId = d.documents.defaultCoverLetterId ?? id;
      return { ...d, documents: { ...d.documents, coverLetters, defaultCoverLetterId } };
    });
  };

  const removeCoverLetter = async (doc: StoredDoc) => {
    setDraft((d) => {
      const coverLetters = d.documents.coverLetters.filter((c) => c.id !== doc.id);
      const defaultCoverLetterId =
        d.documents.defaultCoverLetterId === doc.id
          ? coverLetters[0]?.id
          : d.documents.defaultCoverLetterId;
      return { ...d, documents: { ...d.documents, coverLetters, defaultCoverLetterId } };
    });
  };

  return (
    <Section
      title="Documents"
      description="Save your profile after adding or removing a file. Choose a résumé in the side panel before filling. AI extraction sends text to your provider."
    >
      <DocList
        title="Résumés"
        docs={docs.resumes}
        defaultId={docs.defaultResumeId}
        onAdd={addResume}
        onRemove={removeResume}
        onSetDefault={setDefaultResume}
      />
      {pdfMsg && (
        <p role="status" className="text-xs text-indigo-300">
          {pdfMsg}
        </p>
      )}
      <DocList
        title="Cover Letters"
        docs={docs.coverLetters}
        defaultId={docs.defaultCoverLetterId}
        onAdd={addCoverLetter}
        onRemove={removeCoverLetter}
        onSetDefault={(id) =>
          setDraft((d) => ({ ...d, documents: { ...d.documents, defaultCoverLetterId: id } }))
        }
      />

      <ResumeTextImport
        value={resumeText}
        onChange={setResumeText}
        onApply={(text) => setDraft((d) => applyParsedResume(d, parseResumeText(text)))}
        onApplyAI={async (text) => {
          const res = await sendTypedToBackground({ type: 'LLM_EXTRACT_RESUME', text });
          if (res?.type !== 'LLM_EXTRACT_RESULT' || !res.data || res.error)
            throw new Error('Extraction unavailable');
          {
            setDraft((d) => mergeExtractedResume(d, res.data));
          }
        }}
      />
    </Section>
  );
}

// §M8 — seed the profile from résumé text (auto-filled when you upload a PDF, or pasted).
// The basic pass fills contact fields/links/skills; the AI pass adds experience &
// education (validated). Both are non-destructive; the user reviews before saving.
function ResumeTextImport({
  value,
  onChange,
  onApply,
  onApplyAI,
}: {
  value: string;
  onChange: (v: string) => void;
  onApply: (text: string) => void;
  onApplyAI: (text: string) => Promise<void>;
}) {
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <div className="rounded-lg border border-dashed border-slate-600 p-4">
      <h3 className="mb-1 text-sm font-semibold text-slate-300">Auto-fill from résumé text</h3>
      <p className="mb-2 text-xs text-slate-500">
        Upload a PDF résumé above (text is extracted automatically) or paste text here, then fill
        empty fields — nothing is overwritten. The basic pass extracts contact details, links, and
        known skills; the AI pass also adds experience &amp; education (needs AI assist in
        Settings).
      </p>
      <TextArea
        ariaLabel="Résumé text"
        value={value}
        onChange={onChange}
        rows={5}
        placeholder="Paste résumé text here…"
      />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button
          disabled={busy || !value.trim()}
          onClick={() => {
            if (!value.trim()) return;
            onApply(value);
            setMsg('Basic fields applied — review the sections ✓');
          }}
        >
          Extract &amp; fill (basic)
        </Button>
        <Button
          variant="ghost"
          disabled={busy || !value.trim()}
          onClick={async () => {
            if (!value.trim()) return;
            setBusy(true);
            setMsg('Extracting with AI…');
            try {
              await onApplyAI(value);
              setMsg('AI extraction applied — review Experience & Education ✓');
            } catch {
              setMsg('AI extraction failed — check your API key/settings.');
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Extracting…' : 'Extract with AI (experience & education)'}
        </Button>
        {msg && (
          <span role="status" className="text-xs text-slate-200">
            {msg}
          </span>
        )}
      </div>
    </div>
  );
}

function DocList({
  title,
  docs,
  defaultId,
  onAdd,
  onRemove,
  onSetDefault,
}: {
  title: string;
  docs: StoredDoc[];
  defaultId?: string;
  onAdd: (file: File | undefined) => Promise<void>;
  onRemove: (doc: StoredDoc) => void;
  onSetDefault: (id: string) => void;
}) {
  const [uploadError, setUploadError] = useState('');
  return (
    <div className="rounded-lg border border-slate-600 p-4">
      {uploadError && <p role="alert">{uploadError}</p>}
      <h3 className="mb-2 text-sm font-semibold text-slate-300">{title}</h3>
      {docs.length === 0 && (
        <p className="mb-2 text-xs text-slate-500">No {title.toLowerCase()} uploaded yet.</p>
      )}
      <ul className="space-y-2">
        {docs.map((doc) => (
          <li
            key={doc.id}
            className="flex items-center justify-between rounded border border-slate-700 px-3 py-2"
          >
            <div className="flex items-center gap-2">
              <span className="text-sm text-slate-400">📄 {doc.label || doc.filename}</span>
              {doc.id === defaultId && (
                <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                  Default
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {doc.id !== defaultId && (
                <Button variant="ghost" onClick={() => onSetDefault(doc.id)}>
                  Set default
                </Button>
              )}
              <Button variant="danger" onClick={() => onRemove(doc)}>
                Remove
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-2">
        <input
          type="file"
          aria-label={'Add ' + title}
          accept=".pdf,.doc,.docx"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            setUploadError('');
            try {
              await onAdd(file);
            } catch {
              setUploadError('Could not store the file. Check available space and try again.');
            }
          }}
          className="text-sm"
        />
      </div>
    </div>
  );
}
