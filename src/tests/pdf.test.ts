import { describe, it, expect, beforeAll } from 'vitest';
import { createRequire } from 'node:module';
import * as pdfjs from 'pdfjs-dist';
import { renderResumePdf } from '@/core/resume/renderResumePdf';
import { extractPdfText, isPdf } from '@/core/parser/pdf';
import type { TailoredResume } from '@/core/resume/tailored';

/**
 * These tests use real PDF bytes, not mocks: the renderer produces a document and the parser
 * reads it back. That round-trip is the only thing that actually proves either one works —
 * a mocked jsPDF would have happily "rendered" a résumé that no reader could open.
 *
 * Two accommodations for the environment, neither of which weakens the assertions:
 *  - pdf.js resolves its worker through a Vite `?url` import, which Node cannot load, so the
 *    worker is repointed at the real file on disk.
 *  - jsdom's File does not implement arrayBuffer(); we supply it. The browser has it.
 */
beforeAll(() => {
  pdfjs.GlobalWorkerOptions.workerSrc = createRequire(import.meta.url).resolve(
    'pdfjs-dist/build/pdf.worker.min.mjs',
  );
});

function bytesOf(file: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result as ArrayBuffer);
    fr.onerror = () => reject(fr.error);
    fr.readAsArrayBuffer(file);
  });
}

/**
 * A File the parser can read, standing in for one the user picked in a browser.
 *
 * `arrayBuffer` hands out a fresh copy per call because pdf.js *transfers* the buffer it is
 * given, leaving the original detached. A real File makes a new buffer each call, so this
 * matches the browser; returning the same one would make the second read in a test blow up
 * for reasons that have nothing to do with the code under test.
 */
function readableFile(buf: ArrayBuffer, name = 'r.pdf', type = 'application/pdf'): File {
  const f = new File([buf], name, { type });
  Object.defineProperty(f, 'arrayBuffer', { value: async () => buf.slice(0) });
  return f;
}

async function renderAndRead(t: TailoredResume): Promise<{ text: string; buf: ArrayBuffer }> {
  const buf = await bytesOf(renderResumePdf(t));
  return { text: await extractPdfText(readableFile(buf)), buf };
}

const EMPTY: TailoredResume = {
  name: '',
  contact: '',
  summary: '',
  experience: [],
  education: [],
  skills: [],
};

describe('isPdf', () => {
  it('accepts by MIME type and by extension, case-insensitively', () => {
    expect(isPdf(new File([], 'cv.pdf', { type: 'application/pdf' }))).toBe(true);
    // Some browsers hand over an empty type for a drag-and-dropped file.
    expect(isPdf(new File([], 'CV.PDF', { type: '' }))).toBe(true);
    expect(isPdf(new File([], 'cv.docx'))).toBe(false);
    // A .pdf in the middle of the name is not a PDF.
    expect(isPdf(new File([], 'my.pdf.docx'))).toBe(false);
  });
});

describe('renderResumePdf', () => {
  it('produces a file a PDF reader will accept', async () => {
    const { buf } = await renderAndRead({ ...EMPTY, name: 'Ada Lovelace' });
    const bytes = new Uint8Array(buf);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(new TextDecoder().decode(bytes.slice(-6))).toContain('%%EOF');
  });

  it('carries the requested filename and PDF mime type', () => {
    const file = renderResumePdf({ ...EMPTY, name: 'Ada' }, 'ada-tailored.pdf');
    expect(file.name).toBe('ada-tailored.pdf');
    expect(file.type).toBe('application/pdf');
  });

  it('renders every part of the résumé the model produced', async () => {
    const { text } = await renderAndRead({
      name: 'Ada Lovelace',
      contact: 'ada@example.com · London',
      summary: 'Builds analytical engines.',
      experience: [
        {
          title: 'Principal Engineer',
          company: 'Analytical Engines Ltd',
          dates: '1842 — 1852',
          bullets: ['Wrote the first published algorithm', 'Mentored the difference team'],
        },
      ],
      education: [{ degree: 'Mathematics', school: 'Private tuition', dates: '1830' }],
      skills: ['Algorithms', 'Mathematics'],
    });

    for (const expected of [
      'Ada Lovelace',
      'ada@example.com',
      'Builds analytical engines.',
      'Principal Engineer',
      'Analytical Engines Ltd',
      '1842',
      'Wrote the first published algorithm',
      'Mentored the difference team',
      'Mathematics',
      'Private tuition',
      'Algorithms',
    ]) {
      expect(text).toContain(expected);
    }
  });

  it('omits the heading of a section that has no content', async () => {
    // A tailored résumé with no education must not print an empty "EDUCATION" rule.
    const { text } = await renderAndRead({ ...EMPTY, name: 'Ada', summary: 'Short.' });
    expect(text).toContain('SUMMARY');
    expect(text).not.toContain('EDUCATION');
    expect(text).not.toContain('EXPERIENCE');
    expect(text).not.toContain('SKILLS');
  });

  it('falls back to a title when the model returned no name', async () => {
    const { text } = await renderAndRead(EMPTY);
    expect(text).toContain('Résumé');
  });

  it('paginates long content instead of overprinting or dropping it', async () => {
    // Comfortably more than one letter page of bullets; the last one must still survive.
    const bullets = Array.from({ length: 90 }, (_, i) => `Delivered initiative number ${i}`);
    const buf = await bytesOf(
      renderResumePdf({
        ...EMPTY,
        name: 'Ada Lovelace',
        experience: [{ title: 'Engineer', company: 'Acme', dates: '2020', bullets }],
      }),
    );
    const doc = await pdfjs.getDocument({ data: buf.slice(0) }).promise;
    expect(doc.numPages).toBeGreaterThan(1);
    await doc.destroy();

    const text = await extractPdfText(readableFile(buf));
    expect(text).toContain('Delivered initiative number 0');
    expect(text).toContain('Delivered initiative number 89');
  });

  it('wraps a line too long for the page rather than running off it', async () => {
    const long = `Led ${'an exceptionally long and deliberately verbose achievement '.repeat(6)}end.`;
    const { text } = await renderAndRead({
      ...EMPTY,
      name: 'Ada',
      experience: [{ title: 'Engineer', company: 'Acme', dates: '2020', bullets: [long] }],
    });
    // Extraction reflows, so assert the tail survived — that is what running off the page
    // would have lost.
    expect(text).toContain('end.');
  });
});

describe('extractPdfText', () => {
  it('joins the text of every page in order', async () => {
    const bullets = Array.from({ length: 90 }, (_, i) => `Marker${i}`);
    const buf = await bytesOf(
      renderResumePdf({
        ...EMPTY,
        name: 'Ada',
        experience: [{ title: 'Engineer', company: 'Acme', dates: '2020', bullets }],
      }),
    );
    const text = await extractPdfText(readableFile(buf));
    expect(text.indexOf('Marker0')).toBeLessThan(text.indexOf('Marker89'));
  });

  it('collapses runs of whitespace and trims', async () => {
    const { text } = await renderAndRead({ ...EMPTY, name: 'Ada Lovelace' });
    expect(text).not.toMatch(/[ \t]{2,}/);
    expect(text).toBe(text.trim());
  });

  it('rejects a file that is not a PDF at all', async () => {
    const junk = new TextEncoder().encode('this is a Word document, honestly').buffer;
    await expect(extractPdfText(readableFile(junk, 'fake.pdf'))).rejects.toThrow();
  });

  it('rejects a truncated PDF rather than returning partial text', async () => {
    // The realistic corruption: a download that stopped halfway. It has a valid header, so
    // anything sniffing magic bytes alone would wave it through.
    const { buf } = await renderAndRead({ ...EMPTY, name: 'Ada', summary: 'Whole document.' });
    const half = buf.slice(0, Math.floor(buf.byteLength / 2));
    expect(new TextDecoder().decode(half.slice(0, 5))).toBe('%PDF-');
    await expect(extractPdfText(readableFile(half, 'truncated.pdf'))).rejects.toThrow();
  });

  it('rejects an empty file', async () => {
    await expect(extractPdfText(readableFile(new ArrayBuffer(0), 'empty.pdf'))).rejects.toThrow();
  });
});
