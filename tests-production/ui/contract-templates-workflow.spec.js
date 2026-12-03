'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture,openOrder}=require('./helpers');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=','base64');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(120000);

for(const scenario of [
 {env:'PMF_UI_CONTRACT_WRITE_INDIVIDUAL_CASH_ORDER_ID',customer:'individual',purchase:'cash',template:'individual_cash'},
 {env:'PMF_UI_CONTRACT_WRITE_INDIVIDUAL_LOAN_ORDER_ID',customer:'individual',purchase:'bank_loan',template:'individual_bank_loan'},
 {env:'PMF_UI_CONTRACT_WRITE_COMPANY_CASH_ORDER_ID',customer:'company',purchase:'cash',template:'company_cash'},
 {env:'PMF_UI_CONTRACT_WRITE_COMPANY_LOAN_ORDER_ID',customer:'company',purchase:'bank_loan',template:'company_bank_loan'},
]){
 test(`A04: tạo hợp đồng, xem mẫu và gắn bản cứng TEST ${scenario.template}`,async({browser},testInfo)=>{
  test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||!credentials('SALE')||!process.env[scenario.env],
    `BLOCKED: write flag, RUN_ID, SALE and dedicated ${scenario.env} required`);
  const orderId=fixtureId(scenario.env),{context,page}=await login(browser,'SALE',testInfo);
  try{
   const order=await taggedFixture(page,'orders',orderId);
   test.skip(order.purchaseType!==scenario.purchase||['cancelled','closed','completed','delivered'].includes(order.status),
    'BLOCKED: order must be open and have the requested purchase type');
   const customer=await page.request.get(`${baseUrl()}/api/v1/customers/${order.customerId}`);expect(customer.status()).toBe(200);
   test.skip((await customer.json()).data.customerType!==scenario.customer,'BLOCKED: incorrect customer type');
   const summaryResponse=await page.request.get(`${baseUrl()}/api/v1/orders/${orderId}/summary`);expect(summaryResponse.status()).toBe(200);
   const summary=(await summaryResponse.json()).data;
   test.skip((summary.approvalSteps||[]).some(step=>step.status==='approved')||
    (summary.documents||[]).some(doc=>doc.documentType==='contract'),
    'BLOCKED: order must have no approved step and no existing contract document');
   await openOrder(page,orderId);
   const section=page.locator('#contract-section-body');
   await expect(section).toContainText(scenario.template,{timeout:30000});
   const versionResponse=page.waitForResponse(r=>/^\/api\/v1\/documents\/[^/]+\/versions$/.test(new URL(r.url()).pathname)&&r.request().method()==='POST');
   await section.getByRole('button',{name:'Tạo hợp đồng mềm',exact:true}).click();
   const versionCreated=await versionResponse;expect(versionCreated.status()).toBe(201);
   const version=(await versionCreated.json()).data;expect(version.templateCode).toBe(scenario.template);expect(version.isSigned).toBe(false);
   await expect(page.locator('#pmf-modal-root')).toHaveAttribute('aria-hidden','false',{timeout:30000});
   await expect(page.locator('#pmf-modal-title')).toContainText(scenario.template);
   await expect(page.locator('#pmf-modal-body')).toContainText(order.orderCode);
   await expect(page.locator('#pmf-modal-body')).toContainText('Điều khoản cố định');
   await expect(page.locator('#pmf-modal-body input, #pmf-modal-body textarea, #pmf-modal-body select')).toHaveCount(0);
   await page.locator('#pmf-modal-cancel-btn').click();
   const list=await page.request.get(`${baseUrl()}/api/v1/orders/${orderId}/documents`);expect(list.status()).toBe(200);
   const docs=(await list.json()).data.filter(d=>d.documentType==='contract');expect(docs).toHaveLength(1);
   const docId=docs[0].id;
   await page.locator('#contract-signed-file-input').setInputFiles({name:`${process.env.PMF_RUN_ID}-SIGNED-TEST.png`,mimeType:'image/png',buffer:png});
   const attach=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/documents/${docId}/signed-versions`&&r.request().method()==='POST');
   await section.getByRole('button',{name:'Tải ảnh/PDF bản cứng đã ký',exact:true}).click();
   const attached=await attach;expect(attached.status()).toBe(201);
   const signed=(await attached.json()).data;expect(signed.isSigned).toBe(true);expect(signed.fileId).toBeTruthy();
   const versions=await page.request.get(`${baseUrl()}/api/v1/documents/${docId}/versions`);expect(versions.status()).toBe(200);
   const saved=(await versions.json()).data;expect(saved.some(v=>v.id===version.id&&!v.isSigned&&v.templateCode===scenario.template)).toBe(true);
   expect(saved.some(v=>v.id===signed.id&&v.isSigned&&v.fileId===signed.fileId)).toBe(true);
   await expect(page.locator('#contract-status-badge')).toContainText('đã ký',{ignoreCase:true,timeout:30000});
  }finally{await context.close();}
 });
}
