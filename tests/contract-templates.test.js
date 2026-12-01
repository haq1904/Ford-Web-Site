const test=require('node:test');
const assert=require('node:assert/strict');
const {selectContractTemplate,resolveApprovedTemplate}=require('../src/modules/contracts/templates');

test('server selects one fixed template from customer and purchase types',()=>{
  assert.equal(selectContractTemplate('individual','cash'),'individual_cash');
  assert.equal(selectContractTemplate('individual','bank_loan'),'individual_bank_loan');
  assert.equal(selectContractTemplate('company','cash'),'company_cash');
  assert.equal(selectContractTemplate('company','bank_loan'),'company_bank_loan');
  for(const [customer,purchase] of [['individual','loan'],['__proto__','cash'],['company',null]]) assert.throws(()=>selectContractTemplate(customer,purchase),{status:422,code:'BUSINESS_RULE_UNCONFIGURED'});
});

test('unapproved or unversioned template cannot be used',()=>{
  const good={approved:true,version:'2026-01',sha256:'a'.repeat(64),templateId:'approved-id'};
  const registry={individual_cash:good};
  assert.deepEqual(resolveApprovedTemplate('individual','cash',registry),{code:'individual_cash',version:'2026-01',sha256:'a'.repeat(64),templateId:'approved-id'});
  assert.throws(()=>resolveApprovedTemplate('company','cash',registry),{code:'BUSINESS_RULE_UNCONFIGURED'});
  assert.throws(()=>resolveApprovedTemplate('individual','cash',{individual_cash:{...good,approved:false}}),{code:'BUSINESS_RULE_UNCONFIGURED'});
  assert.throws(()=>resolveApprovedTemplate('individual','cash',{individual_cash:{...good,sha256:'bad'}}),{code:'BUSINESS_RULE_UNCONFIGURED'});
});
