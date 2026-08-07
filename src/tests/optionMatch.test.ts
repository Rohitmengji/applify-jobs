import { describe, it, expect } from 'vitest';
import { matchNumericBucket, matchDuration, matchOptionSemantic } from '@/core/engine/optionMatch';

describe('matchNumericBucket', () => {
  const buckets = ['0-2 years', '3-5 years', '6-10 years', '10+ years'];

  it('fits a bare number into the range that contains it', () => {
    expect(matchNumericBucket(buckets, '4')).toBe('3-5 years');
    expect(matchNumericBucket(buckets, '8 years')).toBe('6-10 years');
  });

  it('prefers a range that strictly contains the value over one it only touches', () => {
    expect(matchNumericBucket(['3-5 years', '5-7 years'], '5')).toBe('3-5 years');
    expect(matchNumericBucket(['3-5 years', '5-7 years'], '6')).toBe('5-7 years');
  });

  it('handles open-ended and comparative buckets', () => {
    expect(matchNumericBucket(buckets, '15')).toBe('10+ years');
    expect(matchNumericBucket(['Less than 1 year', '1-3 years', 'More than 3 years'], '5')).toBe(
      'More than 3 years',
    );
    expect(matchNumericBucket(['None', '1-3 years', '4+ years'], '0')).toBe('None');
  });

  it('refuses to guess when the options are not a bucket list', () => {
    expect(matchNumericBucket(['Yes', 'No', 'Prefer not to say'], '5')).toBeNull();
    expect(matchNumericBucket(buckets, 'Remote')).toBeNull();
  });

  it('returns null when the value falls outside every bucket', () => {
    expect(matchNumericBucket(['1-3 years', '4-6 years'], '10')).toBeNull();
  });
});

describe('matchDuration', () => {
  const notice = ['Immediate', '2 weeks', '1 month', '2 months', '3 months'];

  it('matches equivalent durations expressed in different units', () => {
    expect(matchDuration(notice, '30 days')).toBe('1 month');
    expect(matchDuration(notice, '4 weeks')).toBe('1 month');
    expect(matchDuration(notice, '90 days')).toBe('3 months');
    expect(matchDuration(notice, 'Immediately')).toBe('Immediate');
  });

  // 2 weeks is not 1 month — a wrong notice period is worse than a blank one.
  it('leaves genuinely different commitments for the user', () => {
    expect(matchDuration(['2 weeks', '2 months'], '1 month')).toBeNull();
    expect(matchDuration(notice, 'Negotiable')).toBeNull();
  });
});

describe('matchOptionSemantic', () => {
  it('is inert on empty input', () => {
    expect(matchOptionSemantic([], '5')).toBeNull();
    expect(matchOptionSemantic(['0-2 years'], '   ')).toBeNull();
  });
});
