'use strict';
const {test, expect} = require('@playwright/test');
const {baseUrl, credentials, fixtureId, login, taggedFixture} = require('./helpers');

test.use({trace:'off', screenshot:'off', video:'off'});
test.setTimeout(120000);
test('D02/D03: hồ sơ đăng ký chỉ cho nhân viên được giao nhập kết quả', async ({browser}, testInfo) => {
  const required = ['SALE','REGISTRATION','REGISTRATION_B'];
  test.skip(!process.env.PMF_BASE_URL || !process.env.PMF_RUN_ID || !process.env.PMF_UI_REGISTRATION_CASE_ID ||
    !process.env.PMF_UI_REGISTRATION_ORDER_ID || required.some(role => !credentials(role)),
  'BLOCKED: tagged order, accepted assigned case and SALE/REGISTRATION/REGISTRATION_B accounts required');
  const caseId=fixtureId('PMF_UI_REGISTRATION_CASE_ID');
  const orderId=fixtureId('PMF_UI_REGISTRATION_ORDER_ID');
  const sessions={};
  try {
    for(const role of required) sessions[role]=await login(browser,role,testInfo);
    const ids=[];
    for(const role of required) {
      const me=await sessions[role].page.request.get(`${baseUrl()}/api/v1/auth/me`);
      expect(me.status()).toBe(200);
      const session=(await me.json()).data;
      const roles=session.roles.map(r=>String(r).toLowerCase());
      expect(roles.length,`${role} must have exactly one role`).toBe(1);
      expect(role==='SALE'?['sale']:['registration','dangky']).toContain(roles[0]);
      ids.push(session.user.id);
    }
    expect(new Set(ids).size).toBe(required.length);
    await taggedFixture(sessions.SALE.page,'orders',orderId);
    const assigned=await sessions.REGISTRATION.page.request.get(`${baseUrl()}/api/v1/registration-cases/${caseId}`);
    expect(assigned.status()).toBe(200);
    const row=(await assigned.json()).data;
    expect(row.orderId).toBe(orderId);
    expect(row.assignedTo).toBe(ids[1]);
    test.skip(row.status!=='accepted' || row.actionCapabilities?.updateResult!==true,
      'BLOCKED: registration fixture must be accepted and assigned to the test account');
    const other=await sessions.REGISTRATION_B.page.request.get(`${baseUrl()}/api/v1/registration-cases/${caseId}`);
    expect([403,404]).toContain(other.status());
    for(const [role, allowed] of [['REGISTRATION',true],['SALE',false]]) {
      const page=sessions[role].page;
      await page.goto(`${baseUrl()}/registration/checklist?caseId=${caseId}`,{waitUntil:'domcontentloaded'});
      const selector=page.locator('#select-order-target');
      await expect(selector.locator(`option[value="${caseId}"]`)).toHaveCount(1,{timeout:30000});
      await selector.selectOption(caseId);
      if(allowed) {
        await expect(page.locator('#api-case-plate')).toBeEnabled();
        await expect(page.locator('#api-case-result-upload-controls')).toBeVisible();
        await expect(page.locator('#btn-complete-case')).toBeVisible();
      } else {
        await expect(page.locator('#api-case-plate')).toBeDisabled();
        await expect(page.locator('#api-case-result-upload-controls')).toBeHidden();
        await expect(page.locator('#btn-complete-case')).toBeHidden();
      }
    }
  } finally {await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
});
