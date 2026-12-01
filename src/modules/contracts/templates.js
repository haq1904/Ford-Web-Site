const { ApiError } = require('../../shared/errors');

// Codes are internal identifiers, not a claim that any reference PDF has been approved.
const CODES = Object.freeze({
  individual: Object.freeze({ cash: 'individual_cash', bank_loan: 'individual_bank_loan' }),
  company: Object.freeze({ cash: 'company_cash', bank_loan: 'company_bank_loan' }),
});

function selectContractTemplate(customerType, purchaseType) {
  const code = Object.hasOwn(CODES,customerType) && Object.hasOwn(CODES[customerType],purchaseType)
    ? CODES[customerType][purchaseType] : null;
  if (!code) throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Loai khach hoac hinh thuc mua chua duoc cau hinh.');
  return code;
}

/** Resolve only server-configured, explicitly approved and versioned templates. */
function resolveApprovedTemplate(customerType,purchaseType,registry) {
  const code=selectContractTemplate(customerType,purchaseType);
  const entry=registry && Object.hasOwn(registry,code) ? registry[code] : null;
  if (!entry || entry.approved !== true || typeof entry.version !== 'string' || !entry.version.trim() ||
      typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(entry.sha256) ||
      typeof entry.templateId !== 'string' || !entry.templateId.trim()) {
    throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Mau hop dong chua duoc phe duyet.');
  }
  return {code,version:entry.version,sha256:entry.sha256.toLowerCase(),templateId:entry.templateId};
}
module.exports={selectContractTemplate,resolveApprovedTemplate};
