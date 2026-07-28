import { describe, it, expect, beforeEach } from 'vitest';
import {
  setReactInputValue,
  setNativeSelect,
  setRadioGroup,
  setCheckbox,
  setSearchMultiSelect,
  setDate,
  coerceValueForField,
  extractNumber,
  snapshotFieldValue,
  revertFieldValue,
} from '@/core/engine/fill';
import type { DetectedField, FieldKind, FieldSignals } from '@/core/types';

function fld(kind: FieldKind, signals: Partial<FieldSignals> = {}, uid = 'x'): DetectedField {
  return {
    uid,
    kind,
    signals: {
      label: '',
      name: '',
      id: '',
      placeholder: '',
      ariaLabel: '',
      autocomplete: '',
      nearbyText: '',
      required: false,
      ...signals,
    },
    mappedKey: null,
    confidence: 1,
    value: null,
    source: 'none',
    filled: false,
  };
}

// jsdom has no layout, so offsetParent is always null and the visibility filter would drop
// every option. Mark elements "visible" so the search/click logic is actually exercised.
function makeVisible(el: HTMLElement) {
  Object.defineProperty(el, 'offsetParent', { value: document.body, configurable: true });
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('setReactInputValue', () => {
  it('sets the value and dispatches input + change + blur', () => {
    const i = document.createElement('input');
    document.body.append(i);
    const seen: string[] = [];
    i.addEventListener('input', () => seen.push('input'));
    i.addEventListener('change', () => seen.push('change'));
    i.addEventListener('blur', () => seen.push('blur'));
    setReactInputValue(i, 'hello');
    expect(i.value).toBe('hello');
    expect(seen).toEqual(['input', 'change', 'blur']);
  });
});

describe('setNativeSelect', () => {
  it('matches an option by visible text', () => {
    document.body.innerHTML =
      '<select><option value="us">United States</option><option value="uk">United Kingdom</option></select>';
    const sel = document.querySelector('select')!;
    expect(setNativeSelect(sel, 'United Kingdom')).toBe(true);
    expect(sel.value).toBe('uk');
  });
  it('returns false when no option matches', () => {
    document.body.innerHTML = '<select><option value="a">Alpha</option></select>';
    expect(setNativeSelect(document.querySelector('select')!, 'Zeta')).toBe(false);
  });
  it('returns false (does not pick the first option) for a blank value', () => {
    document.body.innerHTML =
      '<select><option value="">— select —</option><option value="us">United States</option></select>';
    const sel = document.querySelector('select')!;
    expect(setNativeSelect(sel, '')).toBe(false);
    expect(sel.value).toBe(''); // untouched — still the placeholder
  });
  it('does not substring-match short tokens (No ≠ Norway)', () => {
    document.body.innerHTML =
      '<select><option value="nor">Norway</option><option value="no">No</option></select>';
    const sel = document.querySelector('select')!;
    expect(setNativeSelect(sel, 'No')).toBe(true);
    expect(sel.value).toBe('no'); // exact "No", not "Norway"
  });
});

describe('setRadioGroup', () => {
  it('selects a radio by its label text', () => {
    document.body.innerHTML =
      '<input type="radio" name="g" id="y" value="yes" /><label for="y">Yes</label>' +
      '<input type="radio" name="g" id="n" value="no" /><label for="n">No</label>';
    expect(setRadioGroup('g', 'Yes')).toBe(true);
    expect((document.getElementById('y') as HTMLInputElement).checked).toBe(true);
  });
  it('prefers the exact "No" over a label that merely contains it', () => {
    document.body.innerHTML =
      '<input type="radio" name="g" id="ns" value="ns" /><label for="ns">Not sure</label>' +
      '<input type="radio" name="g" id="n" value="no" /><label for="n">No</label>';
    expect(setRadioGroup('g', 'No')).toBe(true);
    expect((document.getElementById('n') as HTMLInputElement).checked).toBe(true);
    expect((document.getElementById('ns') as HTMLInputElement).checked).toBe(false);
  });
  it('returns false for a blank value', () => {
    document.body.innerHTML =
      '<input type="radio" name="g" id="y" value="yes" /><label for="y">Yes</label>';
    expect(setRadioGroup('g', '')).toBe(false);
  });
});

describe('setSearchMultiSelect (Workday-style skills)', () => {
  // A search box plus a static list of options. The real widget filters async on type; for
  // the test the options are always present, which exercises the match → click → clear loop.
  function setup(optionTexts: string[]) {
    const input = document.createElement('input');
    input.type = 'text';
    document.body.append(input);
    const clicked: string[] = [];
    for (const t of optionTexts) {
      const opt = document.createElement('div');
      opt.setAttribute('role', 'option');
      opt.textContent = t;
      makeVisible(opt);
      opt.addEventListener('click', () => clicked.push(t));
      document.body.append(opt);
    }
    return { input, clicked };
  }

  it('adds each comma-separated skill by clicking its matching option', async () => {
    const { input, clicked } = setup(['Python', 'SQL', 'MySQL', 'Tableau']);
    const added = await setSearchMultiSelect(() => input, 'python, sql, Tableau', '[role=option]');
    expect(added).toBe(3);
    expect(clicked).toEqual(['Python', 'SQL', 'Tableau']);
  });

  it('prefers an exact/prefix match over a substring one (python ≠ IronPython)', async () => {
    const { input, clicked } = setup(['IronPython', 'Python']);
    const added = await setSearchMultiSelect(() => input, 'python', '[role=option]');
    expect(added).toBe(1);
    expect(clicked).toEqual(['Python']);
  });

  it('de-dupes case-insensitively so a skill is not added twice', async () => {
    const { input, clicked } = setup(['SQL']);
    const added = await setSearchMultiSelect(() => input, 'SQL, sql', '[role=option]');
    expect(added).toBe(1);
    expect(clicked).toEqual(['SQL']);
  });
});

describe('extractNumber', () => {
  it('pulls the first number out of prose', () => {
    expect(extractNumber('I have 3 years of experience')).toBe('3');
  });
  it('takes the first of a range', () => {
    expect(extractNumber('3-5 years')).toBe('3');
  });
  it('strips thousands separators', () => {
    expect(extractNumber('$1,200,000')).toBe('1200000');
  });
  it('returns the original when there is no number', () => {
    expect(extractNumber('several')).toBe('several');
  });
});

describe('coerceValueForField', () => {
  it('reduces a numeric input to a bare number (LinkedIn "years" bug)', () => {
    expect(coerceValueForField(fld('number'), 'I have 3 years of experience in React')).toBe('3');
  });
  it('coerces when inputType is number even if kind is text', () => {
    expect(coerceValueForField(fld('text', { inputType: 'number' }), 'around 5+')).toBe('5');
  });
  it('truncates any value to maxLength', () => {
    expect(coerceValueForField(fld('textarea', { maxLength: 5 }), 'abcdefghij')).toBe('abcde');
  });
  it('leaves a normal text value untouched', () => {
    expect(coerceValueForField(fld('text'), 'Hello there')).toBe('Hello there');
  });
  it('does not numeric-coerce a plain text field that mentions a number', () => {
    expect(coerceValueForField(fld('text'), 'Led a team of 3 engineers')).toBe(
      'Led a team of 3 engineers',
    );
  });
});

describe('setDate', () => {
  it('truncates to YYYY-MM for a month input (a full date would be rejected)', () => {
    const i = document.createElement('input');
    i.type = 'month';
    document.body.append(i);
    setDate(i, '2020-06-15');
    expect(i.value).toBe('2020-06');
  });
  it('pads to YYYY-MM-DD for a date input', () => {
    const i = document.createElement('input');
    i.type = 'date';
    document.body.append(i);
    setDate(i, '2020-6-5');
    expect(i.value).toBe('2020-06-05');
  });
});

describe('setCheckbox', () => {
  it('toggles only when needed', () => {
    const c = document.createElement('input');
    c.type = 'checkbox';
    document.body.append(c);
    setCheckbox(c, true);
    expect(c.checked).toBe(true);
    setCheckbox(c, true); // idempotent
    expect(c.checked).toBe(true);
    setCheckbox(c, false);
    expect(c.checked).toBe(false);
  });
});

describe('snapshotFieldValue / revertFieldValue (undo last fill)', () => {
  it('snapshots and reverts a text input', async () => {
    const i = document.createElement('input');
    i.type = 'text';
    i.value = 'Ada';
    i.setAttribute('data-oca-uid', 'a1');
    document.body.append(i);

    const f = fld('text', {}, 'a1');
    const before = snapshotFieldValue(f);
    expect(before).toBe('Ada');

    setReactInputValue(i, 'Grace'); // simulate the fill overwriting it
    expect(i.value).toBe('Grace');

    await revertFieldValue(f, before);
    expect(i.value).toBe('Ada');
  });

  it('reverts a checkbox back to unchecked', async () => {
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.setAttribute('data-oca-uid', 'c1');
    document.body.append(c);

    const f = fld('checkbox', {}, 'c1');
    const before = snapshotFieldValue(f); // unchecked → 'no'
    setCheckbox(c, true);
    expect(c.checked).toBe(true);

    await revertFieldValue(f, before);
    expect(c.checked).toBe(false);
  });

  it('reverts a radio group to "nothing selected" when before was empty', async () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <input type="radio" name="wa" value="yes" data-oca-uid="r1" />
      <input type="radio" name="wa" value="no" data-oca-uid="r1" />
    `;
    document.body.append(root);
    const radios = root.querySelectorAll<HTMLInputElement>('input[name="wa"]');

    const f = fld('radio-group', { name: 'wa' }, 'r1');
    const before = snapshotFieldValue(f); // nothing checked yet
    expect(before).toBe('');

    setRadioGroup('wa', 'yes', root);
    expect(radios[0].checked).toBe(true);

    await revertFieldValue(f, before);
    expect(radios[0].checked).toBe(false);
    expect(radios[1].checked).toBe(false);
  });

  it('reverts a native select to its first option when before was empty', async () => {
    const sel = document.createElement('select');
    sel.innerHTML = `
      <option value="">-- select --</option>
      <option value="us">United States</option>
      <option value="ca">Canada</option>
    `;
    sel.setAttribute('data-oca-uid', 's1');
    document.body.append(sel);

    const f = fld('select-native', {}, 's1');
    const before = snapshotFieldValue(f); // '' — nothing selected
    setNativeSelect(sel, 'ca');
    expect(sel.value).toBe('ca');

    await revertFieldValue(f, before);
    expect(sel.value).toBe('');
  });

  it('never touches file inputs', async () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.setAttribute('data-oca-uid', 'file1');
    document.body.append(input);

    const f = fld('file', {}, 'file1');
    expect(snapshotFieldValue(f)).toBe('');
    await expect(revertFieldValue(f, '')).resolves.toBeUndefined();
  });
});
