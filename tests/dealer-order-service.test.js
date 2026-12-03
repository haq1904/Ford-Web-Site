const test=require('node:test');const assert=require('node:assert/strict');
const {validateRows,suggested}=require('../src/modules/vehicles/dealer-order-service');
const id='11111111-1111-4111-8111-111111111111',variant='22222222-2222-4222-8222-222222222222',color='33333333-3333-4333-8333-333333333333';
const catalog={models:[{id,code:'EVEREST',name:'Ford Everest',is_active:true}],variants:[{id:variant,model_id:id,model_code:'TEK01',name:'Everest Platinum',is_active:true}],colors:[{id:color,code:'PNZAT',name:'Đen',is_active:true}],pairs:[{id:'44444444-4444-4444-8444-444444444444',variant_id:variant,color_id:color,is_active:true,ws_price:'1000.00',approved_retail_price:'1100.00'}],existingVins:[]};
const row={rowNumber:5,variantCode:'TEK01',variantName:'FORD EVEREST PLATINUM',vin:'MNCRFXME6RTM80247',colorCode:'PNZAT',colorName:'ABSOLUTE BLACK',quantity:'1',wsPrice:'1,000',approvedPrice:'1100'};
test('matches existing configuration, retains source metadata, proposes +10% without float rounding',()=>{const [r]=validateRows([{...row,lineTotal:'1000',fromBank:'Bank'}],catalog);assert.deepEqual(r.errors,[]);assert.equal(r.data.matchedPairId,catalog.pairs[0].id);assert.equal(r.data.wsPrice,'1000.00');assert.equal(r.data.suggestedPrice,'1100.00');assert.equal(r.data.lineTotal,'1000');assert.equal(r.data.fromBank,'Bank');assert.equal(suggested('10.05'),'11.06')});
test('validates each VIN, duplicate, quantity and conflicting prices for same configuration',()=>{
 const out=validateRows([row,{...row,rowNumber:6,vin:'MNCRXMXM0RTM24793',wsPrice:'2000'},{...row,rowNumber:7,vin:row.vin,quantity:'2'}],catalog);
 assert.ok(out[1].errors.some(e=>e.field==='wsPrice'));assert.ok(out[2].errors.some(e=>e.field==='vin'));assert.ok(out[2].errors.some(e=>e.field==='quantity'));
 const [existing]=validateRows([row],{...catalog,existingVins:[row.vin.toLowerCase()]});assert.ok(existing.errors.some(e=>e.field==='vin'));
});
test('recognizes model from description for a new variant and demands clarification when unknown',()=>{
 const [known]=validateRows([{...row,variantCode:'NEW99',variantName:'FORD EVEREST 2.3L',colorCode:'NEWCLR',colorName:'Green'}],catalog);assert.equal(known.data.familyCode,'EVEREST');assert.equal(known.data.familyName,'Ford Everest');assert.deepEqual(known.errors,[]);
 const [unknown]=validateRows([{...row,variantCode:'NEW88',variantName:'UNKNOWN MODEL'}],catalog);assert.ok(unknown.errors.some(e=>e.field==='familyCode'));
});
