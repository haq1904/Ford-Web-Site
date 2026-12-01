const test = require('node:test');
const assert = require('node:assert/strict');
const { createRegistrationWorkflowPolicy } = require('../src/modules/registration/workflow-policy');

test('registration creation checks issued invoice and sale inspection on allocated vehicle', async () => {
  const policy = createRegistrationWorkflowPolicy(); let query;
  const client = { async query(sql, args) { query = {sql, args}; return {rows:[{ready:true}]}; } };
  assert.equal(await policy.allowInitial({}, {id:'order'}, client), true);
  assert.deepEqual(query.args, ['order']);
  assert.match(query.sql, /inspection_confirmed_by=o\.sale_id/);
  assert.match(query.sql, /a\.vehicle_id=h\.vehicle_id/);
  assert.match(query.sql, /i\.status='issued'/);
  assert.equal(await policy.allowInitial({}, {id:'order'}, {query:async()=>({rows:[{ready:false}]})}), false);
});

test('case cannot complete without a plate and registration result file', async () => {
  const policy = createRegistrationWorkflowPolicy();
  assert.equal((await policy.caseTransition({}, {status:'pending'}, 'accepted')).allowed, true);
  for (const row of [
    {status:'accepted',license_plate:null,result_file_id:'file'},
    {status:'accepted',license_plate:'  ',result_file_id:'file'},
    {status:'accepted',license_plate:'51A',result_file_id:null},
    {status:'pending',license_plate:'51A',result_file_id:'file'},
  ]) assert.equal((await policy.caseTransition({}, row, 'completed')).allowed, false);
  assert.equal((await policy.caseTransition({}, {status:'accepted',license_plate:'51A',result_file_id:'file'}, 'completed')).allowed, true);
  assert.equal(policy.canEditCase({status:'completed'}), false);
});

test('checklist submission and review stay separate and valid items are protected', async () => {
  const policy = createRegistrationWorkflowPolicy();
  assert.equal((await policy.itemTransition({}, null, 'missing')).allowed, true);
  assert.equal((await policy.itemTransition({}, {status:'missing'}, 'valid')).allowed, false);
  assert.equal((await policy.itemTransition({}, {status:'missing'}, 'submitted')).allowed, true);
  assert.equal((await policy.itemTransition({}, {status:'submitted'}, 'valid')).allowed, true);
  assert.equal(policy.canEditItem({status:'accepted'}, {status:'valid'}), false);
});
