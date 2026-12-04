'use strict';

/**
 * Seller profile configuration for Phu My Ford printable contracts.
 *
 * Provenance note:
 * The default values below are synthetic demo placeholders intended only for
 * demonstration and contract preview rendering. The bank account string is a
 * non-transactable dummy identifier and must NOT be treated as a real corporate
 * settlement account.
 *
 * To override with verified dealer details in deployment, set the optional
 * `SELLER_*` environment variables (e.g. SELLER_COMPANY_NAME, SELLER_ADDRESS,
 * SELLER_REPRESENTATIVE_NAME, SELLER_REPRESENTATIVE_TITLE, SELLER_BANK_NAME,
 * SELLER_BANK_BRANCH, SELLER_BANK_ACCOUNT_HOLDER, SELLER_BANK_ACCOUNT_NUMBER).
 */

const DEFAULT_SELLER_PROFILE = Object.freeze({
  companyName: 'CÔNG TY CỔ PHẦN PHÚ MỸ FORD',
  address: 'Lô B1, Đường C2, KCN Cát Lái 2, Phường Thạnh Mỹ Lợi, TP. Thủ Đức, TP. Hồ Chí Minh',
  representativeName: 'Ông Trần Minh Quân',
  representativeTitle: 'Giám đốc Đại lý',
  bankName: 'Ngân hàng TMCP Ngoại Thương Việt Nam (Vietcombank)',
  bankBranch: 'Chi nhánh TP. Thủ Đức',
  accountHolder: 'CÔNG TY CỔ PHẦN PHÚ MỸ FORD',
  accountNumber: '0000-DEMO-PMF-2026',
});

function readEnvString(env, key, fallback) {
  if (!env || typeof env[key] !== 'string') return fallback;
  const trimmed = env[key].trim();
  return trimmed || fallback;
}

function getSellerProfile(env = process.env) {
  return Object.freeze({
    companyName: readEnvString(env, 'SELLER_COMPANY_NAME', DEFAULT_SELLER_PROFILE.companyName),
    address: readEnvString(env, 'SELLER_ADDRESS', DEFAULT_SELLER_PROFILE.address),
    representativeName: readEnvString(env, 'SELLER_REPRESENTATIVE_NAME', DEFAULT_SELLER_PROFILE.representativeName),
    representativeTitle: readEnvString(env, 'SELLER_REPRESENTATIVE_TITLE', DEFAULT_SELLER_PROFILE.representativeTitle),
    bankName: readEnvString(env, 'SELLER_BANK_NAME', DEFAULT_SELLER_PROFILE.bankName),
    bankBranch: readEnvString(env, 'SELLER_BANK_BRANCH', DEFAULT_SELLER_PROFILE.bankBranch),
    accountHolder: readEnvString(env, 'SELLER_BANK_ACCOUNT_HOLDER', DEFAULT_SELLER_PROFILE.accountHolder),
    accountNumber: readEnvString(env, 'SELLER_BANK_ACCOUNT_NUMBER', DEFAULT_SELLER_PROFILE.accountNumber),
  });
}

function formatSellerRepresentative(profile) {
  if (!profile) return '';
  const name = typeof profile.representativeName === 'string' ? profile.representativeName.trim() : '';
  const title = typeof profile.representativeTitle === 'string' ? profile.representativeTitle.trim() : '';
  if (name && title) return `${name} — ${title}`;
  return name || title;
}

function formatSellerBankInfo(profile) {
  if (!profile) return '';
  const accountNumber = typeof profile.accountNumber === 'string' ? profile.accountNumber.trim() : '';
  const accountHolder = typeof profile.accountHolder === 'string' ? profile.accountHolder.trim() : '';
  const bankName = typeof profile.bankName === 'string' ? profile.bankName.trim() : '';
  const bankBranch = typeof profile.bankBranch === 'string' ? profile.bankBranch.trim() : '';
  const parts = [];
  if (accountNumber) parts.push(`STK: ${accountNumber}`);
  if (accountHolder) parts.push(`Chủ TK: ${accountHolder}`);
  if (bankName) parts.push(bankBranch ? `${bankName} (${bankBranch})` : bankName);
  return parts.join(' — ');
}

module.exports = {
  DEFAULT_SELLER_PROFILE,
  getSellerProfile,
  formatSellerRepresentative,
  formatSellerBankInfo,
};
