/**
 * JARVIS Phase 3 — PII & Secret Guard.
 *
 * Strictly prevents passwords, API keys, payment card numbers (including Luhn
 * check), CVVs, SSNs, Aadhaar, PAN, passport, and government ID numbers from
 * ever entering long-term memory.
 */

export interface PiiScanResult {
  blocked: boolean;
  reasons: string[];
  redactedPreview: string;
}

function passesLuhn(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = digits.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return false;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

const SECRET_RULES: Array<{ label: string; regex: RegExp }> = [
  { label: 'password_or_passcode', regex: /\b(password|passwd|passcode|pin code|secret pin|wifi password)\s*(is|=|:|was)\s*\S+/i },
  { label: 'api_key', regex: /\b(sk-or-v1-|sk-[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{25,}|ghp_[0-9A-Za-z]{20,}|AKIA[0-9A-Z]{16})\b/ },
  { label: 'postgres_credentials', regex: /postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/i },
  { label: 'cvv_or_cvc', regex: /\b(cvv|cvc|security code)\s*(is|=|:)?\s*\d{3,4}\b/i },
  { label: 'ssn', regex: /\b\d{3}-\d{2}-\d{4}\b|\b(ssn|social security)\s*(is|=|:)?\s*\d{9}\b/i },
  { label: 'aadhaar_id', regex: /\b(aadhaar|aadhar|uidai)\s*(number|no|is|=|:)?\s*\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/i },
  { label: 'pan_id', regex: /\b(pan)\s*(card|number|no|is|=|:)?\s*[A-Z]{5}\d{4}[A-Z]\b/i },
  { label: 'passport_id', regex: /\b(passport)\s*(number|no|is|=|:)\s*[A-Z0-9]{6,12}\b/i },
  { label: 'govt_id_generic', regex: /\b(driver'?s? licen[cs]e|national id|voter id|id number|tax id)\s*(is|=|:|no|number)\s*[A-Z0-9-]{5,}/i },
  { label: 'card_number_explicit', regex: /\b(credit card|debit card|card number|card no|visa|mastercard|amex)\s*(is|=|:)?\s*(?:\d[\s-]?){12,19}\b/i },
  { label: 'otp_code', regex: /\b(otp|2fa code|verification code|backup code)\s*(is|=|:)\s*[A-Z0-9-]{4,12}\b/i },
  { label: 'private_key_block', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

export function scanForForbiddenSecrets(text: string): PiiScanResult {
  const reasons: string[] = [];
  let redacted = text;

  for (const rule of SECRET_RULES) {
    if (rule.regex.test(text)) {
      reasons.push(rule.label);
      redacted = redacted.replace(new RegExp(rule.regex.source, rule.regex.flags.includes('i') ? 'gi' : 'g'), '[REDACTED]');
    }
  }

  // Standalone Luhn-valid payment card scan (13–19 digits with optional spaces/dashes)
  const digitRuns = text.match(/\b(?:\d[ -]?){13,19}\b/g) ?? [];
  for (const run of digitRuns) {
    const compact = run.replace(/[ -]/g, '');
    if (passesLuhn(compact)) {
      if (!reasons.includes('payment_card_luhn')) {
        reasons.push('payment_card_luhn');
      }
      redacted = redacted.replace(run, '[REDACTED_CARD]');
    }
  }

  return {
    blocked: reasons.length > 0,
    reasons,
    redactedPreview: redacted.slice(0, 140),
  };
}
