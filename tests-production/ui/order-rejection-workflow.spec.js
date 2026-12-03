'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture,openOrder}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(120000);

for(const s of [
 {step:1,role:'ACCOUNTANT',order:'PMF_UI_REJECT_STEP1_ORDER_ID',vehicle:'PMF_UI_REJECT_STEP1_VEHICLE_ID'},
 {step:2,role:'ADMIN',order:'PMF_UI_REJECT_STEP2_ORDER_ID',vehicle:'PMF_UI_REJECT_STEP2_VEHICLE_ID'},
 {step:3,role:'MANAGER',order:'PMF_UI_REJECT_STEP3_ORDER_ID',vehicle:'PMF_UI_REJECT_STEP3_VEHICLE_ID'},
]){
 test(`A0${s.step+7}: ${s.role} từ chối bước ${s.step} có lý do, hủy đơn và mở xe`,async({browser},testInfo)=>{
  test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||
    process.env.PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS!=='1'||!credentials('SALE')||!credentials(s.role)||!process.env[s.order]||!process.env[s.vehicle],
    `BLOCKED: write and financial flags, SALE/${s.role} and dedicated tagged order/vehicle required`);
  const orderId=fixtureId(s.order),vehicleId=fixtureId(s.vehicle),sessions={};
  try{
   sessions.sale=await login(browser,'SALE',testInfo);sessions.actor=await login(browser,s.role,testInfo);
   const sale=sessions.sale.page,actor=sessions.actor.page;
   await taggedFixture(sale,'orders',orderId);await taggedFixture(sale,'vehicles',vehicleId);
   const sr=await sale.request.get(`${baseUrl()}/api/v1/orders/${orderId}/summary`);expect(sr.status()).toBe(200);
   const summary=(await sr.json()).data;
   test.skip(summary.allocation?.vehicleId!==vehicleId&&summary.activeHold?.vehicleId!==vehicleId,
    'BLOCKED: test vehicle must be active on this test order');
   const expected=['pending','pending','pending'].map((v,i)=>i<s.step-1?'approved':v);
   test.skip(!Array.isArray(summary.approvalSteps)||summary.approvalSteps.map(x=>x.status).join(',')!==expected.join(','),
    `BLOCKED: step ${s.step} must be pending with all preceding steps approved`);
   await openOrder(actor,orderId);
   const card=actor.locator('#approvals-section-body .pmf-step-card').nth(s.step-1);
   await card.getByRole('button',{name:'Từ chối',exact:true}).click();
   await expect(actor.locator('#reject-step-reason')).toBeVisible();
   const writes=[];
   actor.on('request',req=>{if(req.method()==='POST'&&new URL(req.url()).pathname===`/api/v1/orders/${orderId}/approval-steps/${s.step}/reject`)writes.push(req);});
   await actor.locator('#reject-step-reason').fill('');await actor.locator('#pmf-modal-confirm-btn').click();
   await expect(actor.getByText('Vui lòng nhập lý do từ chối (không được để trống).',{exact:true})).toBeVisible();expect(writes).toHaveLength(0);
   const reason=`${process.env.PMF_RUN_ID} rejection step ${s.step}`;
   await actor.locator('#reject-step-reason').fill(reason);
   const decision=actor.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/orders/${orderId}/approval-steps/${s.step}/reject`&&r.request().method()==='POST');
   await actor.locator('#pmf-modal-confirm-btn').click();expect((await decision).status()).toBe(200);
   const order=await sale.request.get(`${baseUrl()}/api/v1/orders/${orderId}`);expect(order.status()).toBe(200);expect((await order.json()).data.status).toBe('cancelled');
   const steps=await sale.request.get(`${baseUrl()}/api/v1/orders/${orderId}/approval-steps`);expect(steps.status()).toBe(200);
   const rejected=(await steps.json()).data.steps.find(x=>x.stepNo===s.step);expect(rejected.status).toBe('rejected');expect(rejected.reason).toBe(reason);
   const released=await sale.request.get(`${baseUrl()}/api/v1/vehicles/${vehicleId}`);expect(released.status()).toBe(200);expect((await released.json()).data.availabilityStatus).toBe('available');
   await openOrder(sale,orderId);await expect(sale.locator('#approvals-section-body .pmf-step-card').nth(s.step-1)).toContainText(reason);
  }finally{await Promise.all(Object.values(sessions).map(x=>x.context.close()));}
 });
}
