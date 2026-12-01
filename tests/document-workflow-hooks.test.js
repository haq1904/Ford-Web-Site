const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocumentWorkflowHooks, assertCurrentSignedContract } = require('../src/modules/documents/workflow-hooks');
const order = { id: 'o', sale_id: 'sale', status: 'new' };

test('signed files must belong to the sale, have the matching purpose, and not belong to another order', async () => {
  const hooks = createDocumentWorkflowHooks();
  let captured;
  const tx = { query: async (sql, values) => { captured = { sql, values }; return { rowCount: 0 }; } };
  await assert.rejects(hooks.assertFileAccess(tx, { actor: 'sale', fileId: 'file', document: { order_id:'o', document_type:'contract' } }), e => e.status === 404);
  assert.deepEqual(captured.values, ['file','sale','o','contract']);
  assert.match(captured.sql,/f\.uploaded_by=\$2/);
  assert.match(captured.sql,/f\.access_scope=\$4/);
  assert.match(captured.sql,/d\.order_id<>\$3/);
});

test('contract editing stops after approval and does not accept unapproved templates', async () => {
  const hooks = createDocumentWorkflowHooks();
  const approved = { query: async () => ({ rowCount: 1 }) };
  await assert.rejects(hooks.assertDocumentEditable(approved, { actor:'sale',order,document:{document_type:'contract'},action:'attachSignedVersion' }), e => e.code === 'ORDER_LOCKED');
  const open = { query: async () => ({ rowCount: 0 }) };
  await assert.rejects(hooks.assertDocumentEditable(open, { actor:'sale',order,document:{document_type:'contract'},action:'createVersion' }), e => e.code === 'BUSINESS_RULE_UNCONFIGURED');
  assert.equal(await hooks.assertDocumentEditable(open, { actor:'sale',order,document:{document_type:'contract'},action:'attachSignedVersion' }),true);
});

test('signed snapshot is compared to current order and items before submit', async () => {
  const hooks = createDocumentWorkflowHooks();
  const state = { change: false, saved: null };
  const tx = { query: async sql => {
    if (/SELECT v\.data_snapshot/.test(sql)) return { rows: state.saved ? [{ data_snapshot:state.saved }] : [] };
    if (/FROM public\.sales_orders o JOIN public\.customers/.test(sql)) return { rows:[{ id:'o',sale_price:state.change?'101.00':'100.00',version:'1' }] };
    if (/FROM public\.order_items/.test(sql)) return { rows:[] };
    throw new Error('Unexpected query');
  } };
  state.saved=await hooks.buildSnapshot(tx,{order,document:{document_type:'contract'}});
  assert.equal(await assertCurrentSignedContract(tx,order),true);
  state.change=true;
  await assert.rejects(assertCurrentSignedContract(tx,order),e=>e.code==='CONTRACT_OUTDATED');
});
