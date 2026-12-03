'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(90000);

const cases=[
  {key:'PMF_UI_BLOCK_PAYMENT_ORDER_ID',code:'HANDOVER_PAYMENT_UNMET',gate:'1. Thanh toán',condition:'payment'},
  {key:'PMF_UI_BLOCK_INSPECTION_ORDER_ID',code:'HANDOVER_CHECKLIST_UNMET',gate:'5. Duyệt & Kiểm tra',condition:'inspection'},
  {key:'PMF_UI_BLOCK_PLATE_ORDER_ID',code:'HANDOVER_DOCUMENTS_UNMET',gate:'2. Hóa đơn & Đăng ký',condition:'plate'},
  {key:'PMF_UI_BLOCK_REGFILE_ORDER_ID',code:'HANDOVER_DOCUMENTS_UNMET',gate:'2. Hóa đơn & Đăng ký',condition:'registrationFile'},
  {key:'PMF_UI_BLOCK_SIGNED_ORDER_ID',code:'HANDOVER_SIGNED_DOCUMENT_UNMET',gate:'4. Biên bản bàn giao',condition:'signed'},
];
for(const scenario of cases){
 test(`D05: bàn giao bị khóa khi thiếu ${scenario.condition}`,async({browser},testInfo)=>{
  test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||!credentials('SALE')||!process.env[scenario.key],
    `BLOCKED: SALE, RUN_ID and dedicated ${scenario.key} required`);
  const id=fixtureId(scenario.key),{context,page}=await login(browser,'SALE',testInfo);
  try{
   await taggedFixture(page,'orders',id);
   const response=await page.request.get(`${baseUrl()}/api/v1/orders/${id}/summary`);expect(response.status()).toBe(200);
   const summary=(await response.json()).data,ho=summary.handover;
   test.skip(!ho?.id,'BLOCKED: order needs an existing handover');
   const detailResponse=await page.request.get(`${baseUrl()}/api/v1/handovers/${ho.id}`);expect(detailResponse.status()).toBe(200);
   const detail=(await detailResponse.json()).data;expect(detail.orderId).toBe(id);
   let missing=false;
   if(scenario.condition==='payment')missing=typeof summary.paymentSummary?.balance==='string'&&Number(summary.paymentSummary.balance)>0;
   if(scenario.condition==='inspection')missing=!detail.inspectionConfirmedAt||!detail.inspectionPhotoFileId;
   if(scenario.condition==='plate')missing=Boolean(summary.registration)&&!summary.registration.licensePlate;
   if(scenario.condition==='registrationFile')missing=Boolean(summary.registration)&&!summary.registration.resultFileId;
   if(scenario.condition==='signed'){
    const docs=Array.isArray(summary.documents)?summary.documents.filter(d=>d.documentType==='handover'):[];
    const versions=await Promise.all(docs.map(async d=>{
      const r=await page.request.get(`${baseUrl()}/api/v1/documents/${d.id}/versions`);expect(r.status()).toBe(200);return (await r.json()).data;
    }));
    missing=versions.every(list=>Array.isArray(list)&&!list.some(v=>v.isSigned&&v.fileId));
   }
   test.skip(!missing,`BLOCKED: fixture must independently establish missing ${scenario.condition}`);
   const check=await page.request.get(`${baseUrl()}/api/v1/handovers/${ho.id}/readiness`);expect(check.status()).toBe(200);
   const readiness=(await check.json()).data;
   expect(readiness.ready,`${scenario.condition} must block handover`).toBe(false);
   expect(readiness.blockers.map(b=>b.code)).toContain(scenario.code);
   await page.goto(`${baseUrl()}/handover/checklist?handoverId=${ho.id}`,{waitUntil:'domcontentloaded'});
   await expect(page.locator('#select-handover-target')).toHaveValue(ho.id,{timeout:30000});
   await expect(page.locator('#handover-readiness-panel')).toBeVisible();
   const gate=page.locator('#handover-readiness-gates > div').filter({hasText:scenario.gate});
   await expect(gate).toContainText('Chưa đạt',{timeout:30000});
   await expect(page.locator('#btn-complete-handover')).toBeDisabled();
  }finally{await context.close();}
 });
}
