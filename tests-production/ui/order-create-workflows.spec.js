'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(120000);

for(const spec of [
 {name:'A03: tạo và mở lại đơn nháp từ xe đang giữ',mode:'hold',customer:'PMF_UI_CREATE_HOLD_CUSTOMER_ID',vehicle:'PMF_UI_CREATE_HOLD_VEHICLE_ID'},
 {name:'B01: tạo đơn nháp chờ xe không tạo hold',mode:'waiting',customer:'PMF_UI_CREATE_WAIT_CUSTOMER_ID',variant:'PMF_UI_CREATE_WAIT_VARIANT_ID',color:'PMF_UI_CREATE_WAIT_COLOR_ID'},
]){
 test(spec.name,async({browser},testInfo)=>{
  const needed=[spec.customer,...(spec.mode==='hold'?[spec.vehicle]:[spec.variant,spec.color])];
  test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||!credentials('SALE')||needed.some(k=>!process.env[k]),
   `BLOCKED: write flag, RUN_ID, SALE and ${needed.join('/')} fixtures required`);
  const customerId=fixtureId(spec.customer),{context,page}=await login(browser,'SALE',testInfo);
  try{
   const cr=await page.request.get(`${baseUrl()}/api/v1/customers/${customerId}`);expect(cr.status()).toBe(200);
   const customer=(await cr.json()).data;
   expect(customer.legalName).toContain(process.env.PMF_RUN_ID);
   test.skip(!customer.phone||!(customer.identityNumber||customer.taxCode)||!customer.address,
    'BLOCKED: tagged test customer must expose phone, identity/tax number and address to Sale');
   let vehicleId=null,holdId=null;
   if(spec.mode==='hold'){
    vehicleId=fixtureId(spec.vehicle);const vehicle=await taggedFixture(page,'vehicles',vehicleId);
    test.skip(vehicle.availabilityStatus!=='available'||!vehicle.internalCode,'BLOCKED: tagged vehicle must be available with internal code');
    await page.goto(`${baseUrl()}/vehicles`,{waitUntil:'domcontentloaded'});
    await page.locator('#vin-filter-internal-code').fill(vehicle.internalCode);await page.locator('#vin-filter-internal-code').press('Enter');
    const button=page.locator(`.btn-create-hold-row[data-id="${vehicleId}"]`);await expect(button).toBeVisible({timeout:30000});
    const held=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/vehicles/${vehicleId}/holds`&&r.request().method()==='POST');
    await Promise.all([page.waitForURL(url=>url.pathname==='/orders/create'&&url.searchParams.has('holdId')),button.click()]);
    expect((await held).status()).toBe(201);holdId=new URL(page.url()).searchParams.get('holdId');
   }else{
    const variant=fixtureId(spec.variant),color=fixtureId(spec.color);
    await page.goto(`${baseUrl()}/orders/create?mode=waiting&variantId=${variant}&colorId=${color}`,{waitUntil:'domcontentloaded'});
   }
   await expect(page.locator('#order-wizard-form')).toBeVisible({timeout:30000});
   await page.locator('input[name="customer-source"][value="EXISTING"]').check();
   const select=page.locator('#existing-customer-select');
   await expect(select.locator(`option[value="${customerId}"]`)).toHaveCount(1,{timeout:30000});await select.selectOption(customerId);
   await expect(page.locator('#cust-name')).toHaveValue(customer.legalName);
   await page.locator('#wizard-btn-next').click();await expect(page.locator('#wizard-step-2')).toBeVisible();
   if(spec.mode==='waiting'){
    await page.locator('#vehicle-model-select').selectOption(fixtureId(spec.variant));
    await page.locator('#vehicle-color-select').selectOption(fixtureId(spec.color));
   }
   await expect(page.locator('#vehicle-model-select')).not.toHaveValue('');await expect(page.locator('#vehicle-color-select')).not.toHaveValue('');
   await page.locator('#wizard-btn-next').click();await expect(page.locator('#wizard-step-3')).toBeVisible();
   await page.locator('#order-sale-price').fill('100000000');await page.locator('#order-deposit-amount').fill('0');
   await page.locator('#order-note').fill(`${process.env.PMF_RUN_ID} created via UI ${spec.mode}`);
   await page.locator('#wizard-btn-next').click();await expect(page.locator('#wizard-step-4')).toBeVisible();
   await page.locator('#wizard-btn-submit').click();await expect(page.locator('#pmf-modal-root')).toHaveAttribute('aria-hidden','false');
   const createdResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/orders'&&r.request().method()==='POST');
   await page.locator('#pmf-modal-confirm-btn').click();const created=await createdResponse;expect(created.status()).toBe(201);
   const order=(await created.json()).data;expect(order.customerId).toBe(customerId);expect(order.note).toContain(process.env.PMF_RUN_ID);
   const id=order.id;await expect(page).toHaveURL(new RegExp(`/orders/${id}$`),{timeout:30000});
   const read=await page.request.get(`${baseUrl()}/api/v1/orders/${id}/summary`);expect(read.status()).toBe(200);
   const summary=(await read.json()).data;
   if(spec.mode==='hold'){expect(summary.activeHold?.id).toBe(holdId);expect(summary.activeHold?.vehicleId).toBe(vehicleId);}
   else{expect(summary.activeHold).toBeNull();expect(summary.allocation).toBeNull();}
   await page.reload({waitUntil:'domcontentloaded'});
   await expect(page.locator('#order-detail-main')).toHaveAttribute('data-order-id',id);
   const reread=await page.request.get(`${baseUrl()}/api/v1/orders/${id}`);expect(reread.status()).toBe(200);
   expect((await reread.json()).data.note).toContain(process.env.PMF_RUN_ID);
  }finally{await context.close();}
 });
}
