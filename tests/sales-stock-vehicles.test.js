'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createVehicleService } = require('../src/modules/vehicles/service');
const { createVehicleStore } = require('../src/modules/vehicles/store');
const { createPolicies } = require('../src/api/policies');
const actor = { id: '11111111-1111-4111-8111-111111111111' };
const modelId = '22222222-2222-4222-8222-222222222222';

test('sales stock list returns only the approved fields and filters before pagination', async () => {
  const calls=[];
  const db={transaction:async()=>{},query:async(sql,values)=>{
    calls.push({sql,values});
    return sql.includes('count(*)') ? {rows:[{total:21}]} : {rows:[{
      id:'id',variant_id:'variant',color_id:'color',internal_code:'M1',vin:'VIN',
      engine_number:'engine',model_year:2025,source_status:'Sẵn',availability_status:'available',
      has_active_claim:true,note:'secret',sale_id:'private',order_id:'private',location:'private'
    }]};
  }};
  const authStore={getRolesAndPermissions:async()=>({roles:['sale'],permissions:[]})};
  const service=createVehicleService({store:createVehicleStore(db,async()=>{}),policy:createPolicies({db,authStore}).vehicles});
  const result=await service.salesVehicles(actor,{modelId,page:'2',pageSize:'20'});
  assert.deepEqual(result.meta,{page:2,pageSize:20,total:21,totalPages:2});
  assert.equal(result.data[0].salesStatus,'held');
  assert.deepEqual(Object.keys(result.data[0]).sort(),['id','variantId','colorId','internalCode','vin','engineNumber','modelYear','sourceStatus','availabilityStatus','hasActiveClaim','salesStatus'].sort());
  assert.match(calls[0].sql,/vm_filter\.model_id=\$2/);
  assert.deepEqual(calls[1].values,['Sẵn',modelId,20,20]);
  assert.match(calls[1].sql,/h\.ended_at IS NULL/);
  assert.doesNotMatch(calls[1].sql,/h\.expires_at/);
  assert.match(calls[1].sql,/a\.released_at IS NULL/);
  assert.match(calls[1].sql,/exception_pending/);
  assert.match(calls[1].sql,/NOT IN \('sold','delivered','locked','unavailable'\)/);
  assert.doesNotMatch(calls[1].sql,/SELECT v\.\*/);
  await assert.rejects(service.salesVehicles(actor,{modelId:'bad'}),e=>e.status===422);
  await assert.rejects(service.salesVehicles(actor,{vin:'x'.repeat(101)}),e=>e.status===422);
  await assert.rejects(service.salesVehicles(actor,{unexpected:'secret'}),e=>e.status===422);
});

test('only sale, admin and manager can access the sales stock list', async()=>{
  for (const [role,allowed] of [['sale',true],['admin',true],['manager',true],['accountant',false],['registration',false]]) {
    const db={}; const authStore={getRolesAndPermissions:async()=>({roles:[role],permissions:[]})};
    assert.equal(await createPolicies({db,authStore}).vehicles.canViewSalesVehicles(actor),allowed,role);
  }
});
