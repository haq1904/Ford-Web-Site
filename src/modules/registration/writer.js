const {ApiError,invalid}=require('../../shared/errors');

/**
 * idempotent({actorId,key,method,path,body}, operation) must run operation in
 * one DB transaction and return {status,body,headers,replayed}. verifyReplay
 * must check present permissions on the order/case and every returned field.
 */
function createRegistrationWriter({db,idempotent,verifyReplay}) {
 if(!db||typeof db.transaction!=='function'||typeof idempotent!=='function'||typeof verifyReplay!=='function')throw new TypeError('Transactional idempotency and replay policy are required');
 return async (descriptor,operation)=>{
  if(!descriptor.key && descriptor.requiresKey)throw invalid('Idempotency-Key','Can UUID cho thao tac tao.');
  if(!descriptor.key)return db.transaction(operation);
  const request={actorId:descriptor.actorId,key:descriptor.key,method:descriptor.operation,path:`/api/v1${descriptor.path}`,body:{payload:descriptor.body,ifMatch:descriptor.ifMatch}};
  const result=await idempotent(request,operation);
  if(result.replayed && await verifyReplay(descriptor,result)!==true)throw new ApiError(403,'FORBIDDEN','Khong du quyen.');
  return result;
 };
}
module.exports={createRegistrationWriter};
