'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,login}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(90000);

test('E06: quyền quản trị user theo user.manage, độc lập vai trò Admin',async({browser},testInfo)=>{
 test.skip(!process.env.PMF_BASE_URL||!credentials('USER_MANAGE')||!credentials('ADMIN_NO_MANAGE'),
   'BLOCKED: dedicated USER_MANAGE (sale role and user.manage) and ADMIN_NO_MANAGE accounts required');
 const sessions={};
 try{
  sessions.sale=await login(browser,'USER_MANAGE',testInfo);sessions.admin=await login(browser,'ADMIN_NO_MANAGE',testInfo);
  for(const [role,expected] of [['sale',true],['admin',false]]){
   const page=sessions[role].page;
   const me=await page.request.get(`${baseUrl()}/api/v1/auth/me`);expect(me.status()).toBe(200);
   const session=(await me.json()).data;
   test.skip(session.roles.length!==1||String(session.roles[0]).toLowerCase()!==role||
     !Array.isArray(session.permissions)||session.permissions.includes('user.manage')!==expected,
     `BLOCKED: ${role} needs exactly its single role and ${expected?'with':'without'} user.manage`);
   await page.goto(`${baseUrl()}/`,{waitUntil:'domcontentloaded'});
   const nav=page.locator('#pmf-nav-admin-users-item');
   if(expected)await expect(nav).toBeVisible({timeout:30000});else await expect(nav).toBeHidden();
   const response=await page.goto(`${baseUrl()}/admin/users`,{waitUntil:'domcontentloaded'});
   expect(response.status()).toBe(expected?200:403);
   if(expected)await expect(page.locator('#btn-create-user')).toBeVisible({timeout:30000});
   else await expect(page.getByRole('heading',{name:'Không có quyền truy cập'})).toBeVisible();
  }
 }finally{await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
});
