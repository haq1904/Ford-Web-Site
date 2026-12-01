const test=require('node:test');
const assert=require('node:assert/strict');
const {invoiceTransition,loanTransition,applyDisbursement}=require('../src/modules/finance/workflow-policy');
const order={id:'o',status:'new',purchase_type:'bank_loan'};
const request={order_id:'o',status:'pending'};

test('invoice is issued only after approval and verified sufficient receipts',async()=>{
 let sql;
 const client={query:async q=>{sql=q;return {rows:[{approved:true,no_invoice:true,paid:true}]};}};
 assert.deepEqual(await invoiceTransition(client,'a',request,'complete',{},order),{status:'completed',invoiceStatus:'issued'});
 assert.match(sql,/payment_confirmations/);assert.match(sql,/bank_disbursement/);assert.match(sql,/refund_requests/);assert.match(sql,/order_items/);
 for(const row of [{approved:false,no_invoice:true,paid:true},{approved:true,no_invoice:true,paid:false},{approved:true,no_invoice:false,paid:true}])
  await assert.rejects(invoiceTransition({query:async()=>({rows:[row]})},'a',request,'complete',{},order),e=>e.code==='BUSINESS_RULE_UNMET');
});
test('loan approval needs real notice metadata and does not itself record a disbursement',async()=>{
 const approved={status:'approved',bankName:'Bank',approvalNoticeFileId:'file',approvalNoticeDate:'2026-12-01',expectedFinancedAmount:'100.00'};
 assert.equal(await loanTransition({},'a',null,approved,order),true);
 await assert.rejects(loanTransition({},'a',null,{...approved,expectedFinancedAmount:'0.00'},order),e=>e.code==='BUSINESS_RULE_UNMET');
 await assert.rejects(loanTransition({},'a',null,{...approved,approvalNoticeFileId:null},order),e=>e.code==='BUSINESS_RULE_UNMET');
 await assert.rejects(loanTransition({},'a',null,{status:'rejected',note:'Ngân hàng từ chối'},order),e=>e.code==='INVALID_TRANSITION');
 assert.equal(await loanTransition({query:async()=>({rowCount:0})},'a',{status:'reviewing'},{status:'rejected',note:'Ngân hàng từ chối'},order),true);
 await assert.rejects(loanTransition({query:async()=>({rowCount:1})},'a',{status:'reviewing'},{status:'rejected',note:'Ngân hàng từ chối'},order),e=>e.code==='INVALID_TRANSITION');
 assert.equal(await applyDisbursement({query:async()=>({rowCount:1})},'a',{order_id:'o'}),true);
 await assert.rejects(applyDisbursement({query:async()=>({rowCount:0})},'a',{order_id:'o'}),e=>e.code==='BUSINESS_RULE_UNMET');
});
test('loan amounts already approved cannot be silently cleared or changed',async()=>{
 const previous={status:'approved',bank_name:'Bank',approval_notice_file_id:'f',approval_notice_date:'2026-12-01',expected_financed_amount:'100.00'};
 await assert.rejects(loanTransition({},'a',previous,{status:'approved',approvalNoticeFileId:null},order),e=>e.code==='INVALID_TRANSITION');
 await assert.rejects(loanTransition({},'a',previous,{status:'reviewing'},order),e=>e.code==='INVALID_TRANSITION');
});
