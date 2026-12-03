'use strict';

// Verify JSON evidence returned by the Supabase MCP read-only queries. No DB or
// network access. A worker PASS here is about observed state only, not causality.
const fs=require('node:fs');
const assert=require('node:assert/strict');
const [mode,firstPath,secondPath,thirdPath]=process.argv.slice(2);
function read(path){
  if(!path)throw new Error('Evidence JSON path is required');
  let value=JSON.parse(fs.readFileSync(path,'utf8'));
  if(Array.isArray(value)){if(value.length!==1)throw new Error('BLOCKED: expected one MCP result row');value=value[0];}
  if(value?.evidence)value=value.evidence;
  if(!value||typeof value!=='object')throw new Error('BLOCKED: invalid MCP evidence object');
  if(Number(value.matches)!==1)throw new Error('BLOCKED: scope did not match exactly one tagged fixture');
  return value;
}
function n(v){const result=Number(v);if(!Number.isSafeInteger(result)||result<0)throw new Error('Invalid evidence count');return result;}
function time(v,label){const x=Date.parse(v);if(!Number.isFinite(x))throw new Error(`Invalid ${label}`);return x;}
function event(path,type){
  if(!path)throw new Error('BLOCKED: API JSONL artifact is required');
  const rows=fs.readFileSync(path,'utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
  const found=rows.filter(row=>row.type===type);if(found.length!==1)throw new Error(`BLOCKED: expected exactly one ${type} event`);return found[0];
}
try{
  if(mode==='queue'){
    const value=read(firstPath),uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if(!uuid.test(secondPath||'')||!uuid.test(thirdPath||'')||secondPath.toLowerCase()===thirdPath.toLowerCase())throw new Error('BLOCKED: queue requires two distinct order UUIDs');
    assert.equal(n(value.total),2,'queue must contain only the two dedicated orders');
    assert.deepEqual(value.taggedOrderIds,[secondPath,thirdPath],'database queue must follow the payment confirmation order');
    console.log(JSON.stringify({result:'DB_ASSERTIONS_PASS',note:'Compare API/UI results; this query checks only the captured state.'}));
  }else if(mode==='worker'){
    const before=read(firstPath),after=read(secondPath);
    for(const key of ['runId','vehicleId','orderId','holdId','expiresAt'])assert.equal(before[key],after[key],`${key} differs across observations`);
    const expiry=time(before.expiresAt,'expiry'),pre=time(before.observedAt,'pre-observation'),post=time(after.observedAt,'post-observation');
    assert.ok(pre<expiry,'before snapshot must be captured before expiry');
    assert.ok(post>expiry,'after snapshot must be captured after expiry');
    assert.ok(before.submittedAt,'order must be submitted before snapshot');
    assert.equal(before.endedAt,null,'hold must be open in before snapshot');
    assert.equal(n(before.approvedSteps),0,'approval must not have occurred');
    assert.equal(n(before.activeHolds),1,'expected one active hold before expiry');
    assert.equal(n(before.activeAllocations),0);assert.equal(n(before.activeProposals),0);
    assert.equal(after.endReason,'expired');assert.ok(time(after.endedAt,'end time')>=expiry,'hold ended before deadline');
    assert.equal(after.orderStatus,'cancelled');assert.ok(time(after.cancelledAt,'cancellation')>=expiry);
    assert.equal(after.vehicleStatus,'available');assert.equal(n(after.approvedSteps),0);
    assert.equal(n(after.activeHolds),0);assert.equal(n(after.activeAllocations),0);assert.equal(n(after.activeProposals),0);
    assert.equal(n(after.saleExpiryNotifications),1,'Sale must have exactly one expiry notification for this hold');
    if(n(before.pendingPayments)+n(before.confirmedPayments)>0)assert.equal(n(after.saleExpiryRefundReminders),1,'expiry notification must mention the refund workflow when there is a payment request');
    if(n(before.pendingPayments)>0||n(before.confirmedPayments)>0)assert.equal(n(after.saleExpiryRefundReminders),1,'Sale must be reminded to reconcile/refund when the test order has a payment');
    assert.equal(n(after.pendingPayments),n(before.pendingPayments),'pending payment must not be silently confirmed');
    assert.equal(n(after.confirmedPayments),n(before.confirmedPayments),'received money must not be invented');
    assert.equal(n(after.completedRefunds),0,'refund must not be silently marked complete');
    console.log(JSON.stringify({result:'STATE_ASSERTIONS_PASS',workerCause:'NOT_PROVEN_BY_SQL_ALONE',instruction:'Verify worker configuration/logs and no on-demand expiry calls between snapshots.'}));
  }else if(mode==='claims'){
    const after=read(firstPath);
    assert.equal(n(after.activeHolds),1,'exactly one hold should survive the concurrent hold requests');
    assert.equal(n(after.activeProposals),0);assert.equal(n(after.activeAllocations),0);
    console.log(JSON.stringify({result:'DB_ASSERTIONS_PASS',note:'Also verify two concurrent API responses were 201 and 409.'}));
  }else if(mode==='claim-race'){
    const before=read(firstPath),after=read(secondPath),response=event(thirdPath,'responses');
    for(const k of ['runId','vehicleId']){assert.equal(before[k],after[k],`${k} differs`);assert.equal(after[k],response[k],`${k} differs from API artifact`);}
    assert.ok(time(before.observedAt,'before time')<=time(after.observedAt,'after time'));
    for(const k of ['activeHolds','activeProposals','activeAllocations'])assert.equal(n(before[k]),0,`precondition ${k}`);
    assert.equal(n(after.activeHolds)+n(after.activeProposals)+n(after.activeAllocations),1,'exactly one claim must remain');
    if(response.holdStatus===201){
      assert.equal(response.otherStatus,409);assert.equal(n(after.activeHolds),1);
      assert.deepEqual(after.activeHoldIds,[response.holdId]);
    }else if(response.mode==='proposal'&&response.otherStatus===201){
      assert.equal(response.holdStatus,409);assert.equal(n(after.activeProposals),1);
      assert.deepEqual(after.activeProposalOrderIds,[response.orderId]);
    }else if(response.mode==='allocation'&&response.otherStatus===200){
      assert.equal(response.holdStatus,409);assert.equal(n(after.activeAllocations),1);
      assert.deepEqual(after.activeAllocationOrderIds,[response.orderId]);
    }else throw new Error('Unexpected competing API responses');
    console.log(JSON.stringify({result:'DB_AND_API_ASSERTIONS_PASS',note:'One observed schedule only; repeat with isolated fixtures to explore other interleavings.'}));
  }else if(mode==='approval-timeout'){
    const before=read(firstPath),after=read(secondPath),response=event(thirdPath,'response');
    for(const k of ['runId','vehicleId','orderId','holdId']){assert.equal(before[k],after[k],`${k} differs`);assert.equal(after[k],response[k],`${k} differs from API artifact`);}
    assert.equal(before.expiresAt,after.expiresAt);const expiry=time(before.expiresAt,'expiry');
    assert.ok(time(before.observedAt,'before time')<expiry);assert.ok(time(after.observedAt,'after time')>expiry);
    assert.ok(before.submittedAt);assert.equal(before.endedAt,null);assert.equal(n(before.approvedSteps),0);assert.equal(n(before.activeHolds),1);
    if(response.status===200){
      assert.equal(after.endReason,'approved');assert.ok(time(after.endedAt,'end time')<expiry,'approval must transfer the hold before expiry');
      assert.notEqual(after.orderStatus,'cancelled');assert.equal(n(after.approvedSteps),1);assert.equal(n(after.activeHolds),0);
      assert.equal(n(after.activeAllocations),1);assert.equal(n(after.activeProposals),0);assert.equal(after.vehicleStatus,'held');
      assert.deepEqual(after.activeAllocationOrderIds,[response.orderId]);
    }else if([409,412].includes(response.status)){
      if(!after.endedAt)throw new Error('BLOCKED: worker has not produced a timeout outcome; check its configuration/logs before classifying');
      assert.equal(after.endReason,'expired');assert.ok(time(after.endedAt,'end time')>=expiry);
      assert.equal(after.orderStatus,'cancelled');assert.equal(n(after.approvedSteps),0);assert.equal(n(after.activeHolds),0);
      assert.equal(n(after.activeAllocations),0);assert.equal(n(after.activeProposals),0);assert.equal(after.vehicleStatus,'available');
      assert.equal(n(after.saleExpiryNotifications),1);assert.equal(n(after.completedRefunds),0);
    }else throw new Error('BLOCKED: approval response was not recorded');
    assert.equal(n(after.confirmedPayments),n(before.confirmedPayments),'race must not lose or duplicate confirmed payments');
    console.log(JSON.stringify({result:'DB_AND_API_ASSERTIONS_PASS',workerCause:'VERIFY_LOGS',note:'Timing is best effort; verify worker configuration, no external writes and actual interleaving.'}));
  }else if(mode==='refund'){
    const before=read(firstPath),after=read(secondPath);
    for(const key of ['runId','orderId'])assert.equal(before[key],after[key],`${key} differs across observations`);
    assert.ok(time(before.observedAt,'before time')<=time(after.observedAt,'after time'));
    for(const key of ['pendingRefunds','approvedRefunds','completedRefunds'])assert.equal(n(before[key]),0,`preflight ${key}`);
    assert.equal(n(after.pendingRefunds),1);assert.equal(n(after.approvedRefunds),0);assert.equal(n(after.completedRefunds),0);
    assert.ok(n(after.refundItems)>0,'pending refund must have payment items');
    console.log(JSON.stringify({result:'DB_ASSERTIONS_PASS',note:'Also verify two concurrent API responses were 201 and 409.'}));
  }else if(mode==='refund-complete'){
    const before=read(firstPath),after=read(secondPath);
    for(const key of ['runId','orderId'])assert.equal(before[key],after[key],`${key} differs`);
    assert.equal(n(before.pendingRefunds),0);assert.equal(n(before.approvedRefunds),1);assert.equal(n(before.completedRefunds),0);
    assert.equal(n(after.pendingRefunds),0);assert.equal(n(after.approvedRefunds),0);assert.equal(n(after.completedRefunds),1);
    assert.equal(n(after.refundItems),n(before.refundItems));
    console.log(JSON.stringify({result:'DB_ASSERTIONS_PASS',note:'Also verify concurrent API responses were one 200 and one 409/412.'}));
  }else if(mode==='handover'){
    const before=read(firstPath),after=read(secondPath);
    for(const key of ['runId','orderId','handoverId'])assert.equal(before[key],after[key],`${key} differs`);
    assert.equal(before.lockedAt,null);assert.equal(before.completedAt,null);
    assert.equal(after.orderStatus,'delivered');assert.equal(after.handoverStatus,'delivered');
    assert.ok(after.lockedAt&&after.completedAt&&after.handoverAt,'delivered order must be timestamped and locked');
    console.log(JSON.stringify({result:'DB_ASSERTIONS_PASS',note:'Also verify concurrent API responses were one 200 and one 409/412.'}));
  }else throw new Error('Usage: node evidence-verify.js worker before.json after.json | claims after.json | claim-race|approval-timeout before.json after.json api.jsonl | refund|refund-complete|handover before.json after.json');
}catch(error){console.error(error.message);process.exitCode=error.message.startsWith('BLOCKED:')?2:1;}
