import type { DetectedField, FieldSignals } from '../types';

// One boundary for detection, review, learning, AI and the final DOM write.
const PRIVATE =
  /\bage\b|gender|\bsex\b|sexual orientation|\brace\b|ethnicity|hispanic|latino|veteran|military|disabilit|criminal|felony|conviction|background check|drug test|password|passcode|one.time|verification code|\botp\b|security code|date of birth|\bdob\b|birth ?date|\bssn\b|social security|social insurance|\bsin\b|national insurance|national id|tax id|\bein\b|passport|driver'?s? licen[cs]e|bank account|routing number|sort code|\biban\b|card number|credit card|debit card|\bcvv\b|aadhaa?r|pan (card|number)|religion|caste|marital status|political affiliation|sexuality|health condition|medical history|signature|consent|agree to|i agree|i accept|acknowledge|certify|privacy policy|terms (and|&) conditions|gdpr|data processing|marketing|subscribe|newsletter/i;
const CONSEQUENTIAL =
  /\bpay\b|salary|compensation|\bctc\b|pay rate|expected pay|\bwages?\b|sponsor|\bvisa\b|work permit|work authori[sz]|authori[sz].*work|right to work|eligible to work|eligibility to work|legally.*work|citizen|immigration|residen(cy|t) status/i;
const SEARCH = /\b(search|filter|keywords?|query|find jobs?)\b/i;

export function isSensitiveLabel(label: string): boolean {
  const text = label.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ');
  return PRIVATE.test(text) || CONSEQUENTIAL.test(text);
}

export function blockedSignals(s: Partial<FieldSignals>): boolean {
  return (
    [
      s.label,
      s.ariaLabel,
      s.legend,
      s.name,
      s.id,
      s.placeholder,
      s.nearbyText,
      s.describedBy,
      s.autocomplete,
      s.inputType,
      s.tableHeader,
      s.testId,
    ].some((v) => typeof v === 'string' && isSensitiveLabel(v)) ||
    /^(password|hidden|search|submit|reset|image)$/i.test(s.inputType ?? '') ||
    /\b(cc-|one-time-code|current-password|new-password|bday)/i.test(s.autocomplete ?? '')
  );
}

export function manualOnly(f: DetectedField): boolean {
  return (
    !!f.mappedKey?.match(/^(eeo|workAuth|salary)\./) ||
    blockedSignals(f.signals) ||
    f.kind === 'checkbox'
  );
}

export function excluded(f: DetectedField): boolean {
  return (
    manualOnly(f) ||
    SEARCH.test(f.signals.label || f.signals.ariaLabel || f.signals.placeholder || f.signals.name)
  );
}

export function canFill(f: DetectedField, threshold: number): boolean {
  return (
    f.source !== 'none' &&
    f.source !== 'llm' &&
    !excluded(f) &&
    !f.existing &&
    f.kind !== 'file' &&
    !!f.value?.trim() &&
    (f.source === 'manual' ||
      f.source === 'learned' ||
      f.source === 'answerBank' ||
      (f.mappedKey !== null && f.confidence >= threshold))
  );
}

export function resumeTarget(fields: DetectedField[]): DetectedField | undefined {
  const matches = fields.filter((f) => {
    if (f.kind !== 'file' || f.existing || excluded(f)) return false;
    const s = f.signals;
    const text = [s.label, s.ariaLabel, s.name, s.id, s.placeholder]
      .join(' ')
      .replace(/[_-]/g, ' ');
    return (
      !/cover|letter|portfolio|photo|transcript|certificate|sample/i.test(text) &&
      /(?:^|[^\p{L}\p{N}])(r[eé]sum[eé]|cv|curriculum vitae)(?:$|[^\p{L}\p{N}])/iu.test(text)
    );
  });
  return matches.length === 1 ? matches[0] : undefined;
}
