'use strict';

const { VI_FROM, VI_TO, foldVietnamese } = require('../../public/js/smart-vehicle-search');

function escapeLike(value) {
  return String(value ?? '').replace(/[\\%_]/g, '\\$&');
}

function foldSearchText(value) {
  return foldVietnamese(value).replace(/\s+/g, ' ').trim();
}

function foldVietnameseSql(expr) {
  return `translate(lower(COALESCE(${expr}, '')), '${VI_FROM}', '${VI_TO}')`;
}

function phoneDigitsSql(expr) {
  return `regexp_replace(COALESCE(${expr}, ''), '\\D', '', 'g')`;
}

function phoneCanonicalSql(expr) {
  const digits = phoneDigitsSql(expr);
  return `CASE WHEN ${digits} ~ '^84[0-9]{8,10}$' THEN ('0' || substring(${digits} FROM 3)) ELSE ${digits} END`;
}

function normalizeVnPhoneCanonical(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (/^84\d{8,10}$/.test(digits)) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

/**
 * Extracts normalized digit patterns when the query looks like a phone number
 * (only digits, whitespace, +, -, ., (, ), /, no alphabetic characters, >= 2 digits).
 * Preserves leading zero while also matching +84 / 84 / trimmed-zero forms.
 */
function extractPhoneSearchPatterns(rawQuery) {
  const s = String(rawQuery ?? '').trim();
  if (!s || /[a-zA-ZÀ-ỹà-ỹ]/.test(s)) return [];
  const digits = s.replace(/\D/g, '');
  if (digits.length < 2) return [];

  const variants = new Set([digits]);
  if (digits.startsWith('84') && digits.length >= 4) {
    variants.add(`0${digits.slice(2)}`);
  }
  if (digits.startsWith('0') && digits.length >= 2) {
    variants.add(`84${digits.slice(1)}`);
  }
  return [...variants].map((d) => `%${escapeLike(d)}%`);
}

module.exports = {
  VI_FROM,
  VI_TO,
  escapeLike,
  foldSearchText,
  foldVietnameseSql,
  phoneDigitsSql,
  phoneCanonicalSql,
  normalizeVnPhoneCanonical,
  extractPhoneSearchPatterns,
};
