import { test, expect } from 'vitest';
import { answerKey, applyRemembered, safeAnswer } from '@/core/engine/memory';
import { canFill, resumeTarget } from '@/core/engine/policy';
import { observedField } from '@/core/engine/observer';

const url = new URL('https://jobs.example.org/dev/1');
const other = new URL('https://jobs.example.org/dev/2');
function input(label: string) {
  const f = observedField(document.createElement('input'));
  f.signals.label = label;
  f.source = 'none';
  return f;
}
test('keeps language and question distinctions across profiles and employers', () => {
  const key = (label: string, id = 'a', page = url) => answerKey(input(label), id, page);
  expect(key('C++ experience?')).not.toEqual(key('C# experience?'));
  expect(key('परिचय')).toBeTruthy();
  expect(key('Favorite editor')).not.toEqual(key('Favorite editor', 'b'));
  expect(key('Favorite editor')).toEqual(key('favorite editor?', 'a', other));
  expect(key('Why this employer?')).not.toEqual(key('Why this employer?', 'a', other));
  expect(key('Why this employer?', 'a', new URL(url + '?email=x'))).toBeNull();
});
test.each([
  'I accept the terms',
  'Date of birth',
  'Social security number',
  'Visa sponsorship',
  'Desired pay',
  'Caste',
  'National ID',
  'PAN number',
  'Gender',
  'Disability',
  'Agree to privacy policy',
  'Password',
  'Search',
  'Select one',
])('never remembers %s', (label) => {
  expect(answerKey(input(label), 'a', url)).toBeNull();
});
test('a secondary signal protects even an innocuous primary label', () => {
  const f = input('Your answer');
  Object.assign(f, { source: 'manual', value: 'abc' });
  f.signals.name = 'expectedSalary';
  expect(canFill(f, 0)).toBe(false);
  expect(safeAnswer('sk-' + 'x'.repeat(24))).toBe(false);
});
test('discards a choice missing from the current options', () => {
  const f = input('Preferred hours');
  f.kind = 'select-native';
  f.signals.options = ['Evening'];
  const key = answerKey(f, 'a', url)!;
  const map = { [key]: { key: null, value: 'Morning', uses: 1, updatedAt: 1 } };
  applyRemembered([f], map, 'a', url);
  expect(f.value).toBeNull();
  f.signals.options.push('Morning');
  applyRemembered([f], map, 'a', url);
  expect(f.value).toBe('Morning');
  expect(canFill({ ...f, existing: true }, 0)).toBe(false);
  expect(canFill({ ...f, source: 'llm' }, 0)).toBe(false);
});
test('only one empty, clearly identified resume destination qualifies', () => {
  const file = (label: string) => ({ ...input(label), kind: 'file' as const });
  const resume = file('Upload résumé');
  expect(resumeTarget([file('Cover letter'), resume])).toBe(resume);
  expect(resumeTarget([resume, file('CV')])).toBeUndefined();
  expect(resumeTarget([file('Upload'), file('Cover letter')])).toBeUndefined();
});
