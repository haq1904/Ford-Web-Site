const test = require('node:test');
const assert = require('node:assert/strict');
const { createRegistrationFilePolicy } = require('../src/modules/registration/file-policy');

const actor={id:'actor'}, record={id:'case',order_id:'order'};
test('registration file links require permitted case, uploader and exact purpose, with occupied slots blocked',async()=>{
  let access=true,uploaded=true,used=false;const calls=[];
  const db={query:async()=>({rows:[],rowCount:0})};
  const client={query:async(sql,args)=>{calls.push({sql,args});return calls.length%2===1?{rows:uploaded?[{id:'file'}]:[]}:{rows:[{used}]};}};
  const policy=createRegistrationFilePolicy({db,canReadCase:async()=>access});
  assert.equal(await policy.canLink(actor,'file',record,client,{kind:'item',itemId:'item'}),true);
  assert.deepEqual(calls[0].args,['file','actor','registration-checklist']);
  assert.match(calls[0].sql,/uploaded_by=\$2/);assert.match(calls[0].sql,/FOR UPDATE OF f/);
  assert.deepEqual(calls[1].args,['file','item','case','item']);
  assert.match(calls[1].sql,/registration_cases[\s\S]*registration_checklist_items[\s\S]*document_versions/);
  used=true;assert.equal(await policy.canLink(actor,'file',record,client,{kind:'case'}),false);
  uploaded=false;assert.equal(await policy.canLink(actor,'file',record,client,{kind:'case'}),false);
  access=false;const before=calls.length;assert.equal(await policy.canLink(actor,'file',record,client,{kind:'case'}),false);assert.equal(calls.length,before);
  assert.equal(await policy.canLink(actor,'file',record,client,{kind:'item'}),false);
});

test('file references are exposed only for the authorized case and matching slot',async()=>{
  let rows=1;const calls=[];const db={async query(sql,args){calls.push({sql,args});return {rowCount:rows}}};
  const policy=createRegistrationFilePolicy({db,canReadCase:async()=>true});
  assert.equal(await policy.canViewFileRef(actor,record,'file','case'),true);
  assert.deepEqual(calls[0].args,['file','registration-result','case','case',null]);
  assert.equal(await policy.canViewFileRef(actor,record,'file','item','item'),true);
  assert.deepEqual(calls[1].args,['file','registration-checklist','item','case','item']);
  rows=0;assert.equal(await policy.canViewFileRef(actor,record,'file','item','item'),false);
  assert.equal(await policy.canViewFileRef(actor,record,'file','item'),false);
});

test('file download rechecks linked case permissions and limits unlinked uploads to owner',async()=>{
  let cases=[],allowed=false;
  const db={async query(){return {rows:cases}}};
  const policy=createRegistrationFilePolicy({db,canReadCase:async()=>allowed});
  const file={id:'file',access_scope:'registration-result',uploaded_by:'actor'};
  assert.equal(await policy.canReadFile(actor,file),true);
  assert.equal(await policy.canReadFile({id:'other'},file),false);
  cases=[record];assert.equal(await policy.canReadFile(actor,file),false);
  allowed=true;assert.equal(await policy.canReadFile(actor,file),true);
  cases=[record,{id:'different'}];assert.equal(await policy.canReadFile(actor,file),false);
  assert.equal(await policy.canReadFile(actor,{...file,access_scope:'other'}),false);
});
