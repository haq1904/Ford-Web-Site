'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createOrderService}=require('../src/modules/orders/service');
const {createInitialLoanWriter}=require('../src/modules/finance/service');
const id='11111111-1111-4111-8111-111111111111',key='22222222-2222-4222-8222-222222222222';
const policy={scope:{kind:'sale',userId:id},canViewPrice:true,canEditPrice:true};
const base={customerId:id,purchaseType:'bank_loan',variantId:id,colorId:id,salePrice:'100000000.00'};
test('loan estimate is created with order in the same transaction, and cannot mark it approved',async()=>{
 const tx={};let observed;
 const writer=createInitialLoanWriter({store:{async createLoan(client,orderId,data){observed={client,orderId,data};return {id};}}});
 const service=createOrderService({db:{transaction:fn=>fn(tx)},store:{async retailPrice(){return {approved_retail_price:'100000000.00'}},async insert(_tx,data){return {id,version:'1',purchase_type:data.purchaseType,sale_id:id}}},assertDependencies:async()=>{},assertOrderChange:async()=>{},executeIdempotent:async({run})=>run(tx),createInitialLoan:writer});
 await service.create(policy,id,key,{...base,initialLoan:{bankName:'Vietcombank',expectedFinancedAmount:'70000000'}});
 assert.equal(observed.client,tx);assert.equal(observed.orderId,id);assert.deepEqual(observed.data,{status:'reviewing',bankName:'Vietcombank',expectedFinancedAmount:'70000000'});
 await assert.rejects(service.create(policy,id,key,{...base,initialLoan:{status:'approved'}}),{status:422});
 await assert.rejects(service.create(policy,id,key,{...base,initialLoan:{expectedFinancedAmount:'0'}}),{status:422});
 await assert.rejects(service.create(policy,id,key,{...base,purchaseType:'cash',initialLoan:{bankName:'VIB'}}),{status:422});
});
