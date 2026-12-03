'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture,openOrder}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});test.setTimeout(180000);

const roleCodes={SALE:['sale'],ACCOUNTANT:['accountant','ketoan'],ADMIN:['admin'],MANAGER:['manager','quanly']};
const owners=['ACCOUNTANT','ADMIN','MANAGER'];
for(const role of Object.keys(roleCodes))for(const [form,viewport] of [['desktop',{width:1366,height:900}],['mobile',{width:375,height:812}]]){
 test(`E04: ${role} chỉ thấy action duyệt đúng bước trên ${form}`,async({browser},testInfo)=>{
  const keys=['PMF_UI_APPROVAL_MATRIX_STEP1_ORDER_ID','PMF_UI_APPROVAL_MATRIX_STEP2_ORDER_ID','PMF_UI_APPROVAL_MATRIX_STEP3_ORDER_ID'];
  test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||!credentials(role)||keys.some(k=>!process.env[k]),
   `BLOCKED: ${role} account and three separately tagged pending-step order fixtures required`);
  const ids=keys.map(fixtureId);expect(new Set(ids).size).toBe(3);
  const {context,page}=await login(browser,role,testInfo);
  try{
   const me=await page.request.get(`${baseUrl()}/api/v1/auth/me`);expect(me.status()).toBe(200);
   const actor=(await me.json()).data;expect(actor.roles).toHaveLength(1);expect(roleCodes[role]).toContain(String(actor.roles[0]).toLowerCase());
   await page.setViewportSize(viewport);
   for(let step=1;step<=3;step++){
    const id=ids[step-1];const order=await taggedFixture(page,'orders',id);
    if(role==='SALE')expect(order.saleId).toBe(actor.user.id);
    const summary=await page.request.get(`${baseUrl()}/api/v1/orders/${id}/summary`);expect(summary.status()).toBe(200);
    const states=(await summary.json()).data.approvalSteps?.map(x=>x.status);
    const expected=['pending','pending','pending'].map((s,i)=>i<step-1?'approved':s);
    test.skip(!Array.isArray(states)||states.join(',')!==expected.join(','),`BLOCKED: fixture must wait on approval step ${step}`);
    await openOrder(page,id);
    const cards=page.locator('#approvals-section-body .pmf-step-card');await expect(cards).toHaveCount(3);
    for(let index=0;index<3;index++){
      const approve=cards.nth(index).getByRole('button',{name:'Duyệt',exact:true});
      const reject=cards.nth(index).getByRole('button',{name:'Từ chối',exact:true});
      if(index===step-1&&role===owners[index]){await expect(approve).toBeVisible();await expect(reject).toBeVisible();}
      else{await expect(approve).toHaveCount(0);await expect(reject).toHaveCount(0);}
    }
   }
  }finally{await context.close();}
 });
}
