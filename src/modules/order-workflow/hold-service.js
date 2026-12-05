'use strict';
const { ApiError, invalid } = require('../../shared/errors');
const { lockQueue } = require('../vehicle-proposals/queue-lock');

const uuid = v => typeof v==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
function requireId(v, field='id') { if (!uuid(v)) throw invalid(field,'UUID khong hop le.'); }
const iso = v => v instanceof Date ? v.toISOString() : v;
function holdDto(h) { return { id:h.id,vehicleId:h.vehicle_id,orderId:h.order_id??null,startedAt:iso(h.started_at),expiresAt:iso(h.expires_at),endedAt:iso(h.ended_at??null),endReason:h.end_reason??null }; }

/**
 * Integrator contracts: authorize(actor,action) must recheck current active role;
 * executeIdempotent reserves and replays in the same transaction as run; events
 * persist audit AND required notifications in the supplied transaction.
 * Lock order: order (when present), vehicle, hold. Workers do not claim rows
 * with FOR UPDATE before acquiring the parent order and vehicle locks.
 */
function createHoldService({ db, store, authorize, executeIdempotent, recordEvent, onVehicleReleased }) {
  if (!db || typeof db.transaction!=='function' || !store || [authorize,executeIdempotent,recordEvent].some(x=>typeof x!=='function')) throw new TypeError('Hold dependencies required');
  async function auth(actor, action) { requireId(actor,'actor'); if(await authorize(actor,action)!==true) throw new ApiError(403,'FORBIDDEN','Khong du quyen.'); }
  async function expireOne(holdId) {
    requireId(holdId);
    return db.transaction(async client => {
      const ref=await store.reference(client,holdId);
      if(!ref) return false;
      if(ref.variant_id && ref.color_id) await lockQueue(client,ref.variant_id,ref.color_id);
      const order=ref.order_id ? await store.lockOrder(client,ref.order_id) : null;
      if(ref.order_id && !order) return false;
      if(!await store.lockVehicle(client,ref.vehicle_id)) return false;
      const hold=await store.lockHold(client,holdId);
      // An attachment after the initial read changes the locking order: retry in a fresh transaction.
      if(!hold || hold.vehicle_id!==ref.vehicle_id || hold.order_id!==ref.order_id) return false;
      if(hold.ended_at || !hold.expired) return false;
      if(order && await store.hasApprovedStep(client,order.id)) return false;
      if(order && !await store.cancelExpiredOrder(client,order.id)) return false;
      const ended=await store.endExpired(client,hold.id);
      if(!ended) throw new Error('Expired hold changed while locked');
      await recordEvent(client,{type:'vehicle_hold.expired',actor:null,entityType:'vehicle_hold',entityId:ended.id,hold:ended,orderId:hold.order_id,saleId:hold.sale_id});
      if(typeof onVehicleReleased==='function' && ref.variant_id && ref.color_id) {
        await onVehicleReleased(client,{variantId:ref.variant_id,colorId:ref.color_id,vehicleId:ref.vehicle_id,actor:null});
      }
      return true;
    });
  }
  return {
    async start(actor,key,vehicleId) {
      await auth(actor,'start'); requireId(key,'Idempotency-Key'); requireId(vehicleId,'vehicleId');
      // Best-effort expiry is separate to preserve the order -> vehicle lock order.
      const current=await store.openForVehicle(db,vehicleId);
      if(current) await expireOne(current.id);
      try {
        const result=await executeIdempotent({actor,key,operation:`vehicles.${vehicleId}.holds.create`,payload:{vehicleId},run:async client=>{
          const vehicle=await store.lockVehicle(client,vehicleId);
          if(!vehicle) throw new ApiError(404,'NOT_FOUND','Khong tim thay xe.');
          if(vehicle.availability_status!=='available' || vehicle.source_status!=='Sẵn' || typeof vehicle.internal_code!=='string' || !vehicle.internal_code.trim()) throw new ApiError(409,'VEHICLE_NOT_AVAILABLE','Xe chua san sang de giu.');
          if(await store.claims(client,vehicleId)) throw new ApiError(409,'VEHICLE_CLAIMED','Xe dang duoc giu, de xuat hoac phan bo.');
          const hold=await store.insert(client,vehicleId,actor);
          await recordEvent(client,{type:'vehicle_hold.started',actor,entityType:'vehicle_hold',entityId:hold.id,hold,saleId:actor});
          return {data:holdDto(hold)};
        }});
        // A replay must not bypass an actor whose role has changed.
        await auth(actor,'start');
        return result;
      } catch(error) {
        if(error.code==='23505' && error.constraint==='vehicle_holds_one_open_per_vehicle') throw new ApiError(409,'VEHICLE_CLAIMED','Xe dang duoc giu.');
        throw error;
      }
    },
    async get(actor,holdId) {
      await auth(actor,'read'); requireId(holdId);
      let hold=await store.readOwned(db,holdId,actor);
      if(!hold) throw new ApiError(404,'NOT_FOUND','Khong tim thay luot giu xe.');
      if (!hold.ended_at && new Date(hold.expires_at).getTime() <= new Date(hold.checked_at).getTime()) {
        await expireOne(hold.id);
        hold=await store.readOwned(db,holdId,actor);
        if(!hold) throw new ApiError(404,'NOT_FOUND','Khong tim thay luot giu xe.');
      }
      return {data:{...holdDto(hold),serverTime:iso(hold.checked_at)}};
    },
    async cancel(actor,key,holdId) {
      await auth(actor,'cancel'); requireId(key,'Idempotency-Key'); requireId(holdId);
      // Replay must not bypass ownership or the actor's current role.
      if (!await store.readOwned(db,holdId,actor)) throw new ApiError(404,'NOT_FOUND','Khong tim thay luot giu xe.');
      const result=await executeIdempotent({actor,key,operation:`vehicle-holds.${holdId}.cancel`,payload:{holdId},run:async client=>{
        const ref=await store.reference(client,holdId);
        if(!ref) throw new ApiError(404,'NOT_FOUND','Khong tim thay luot giu xe.');
        if(ref.variant_id && ref.color_id) await lockQueue(client,ref.variant_id,ref.color_id);
        // No order is modified. Lock vehicle then hold; never acquire an order
        // lock after the vehicle lock, even if another transaction attached it.
        const vehicle=await store.lockVehicle(client,ref.vehicle_id);
        const hold=await store.lockHold(client,holdId);
        if(!vehicle || !hold || hold.sale_id!==actor || hold.vehicle_id!==ref.vehicle_id) throw new ApiError(404,'NOT_FOUND','Khong tim thay luot giu xe.');
        if(hold.order_id) throw new ApiError(409,'HOLD_ALREADY_ATTACHED','Luot giu da gan don, khong the huy tai day.');
        if(hold.ended_at) throw new ApiError(409,'HOLD_ENDED','Luot giu xe da ket thuc.');
        if(hold.expired) throw new ApiError(409,'HOLD_EXPIRED','Luot giu xe da het han.');
        const ended=await store.endCancelled(client,holdId,actor);
        if(!ended) throw new ApiError(409,'HOLD_EXPIRED','Luot giu xe da het han hoac da thay doi.');
        await recordEvent(client,{type:'vehicle_hold.cancelled',actor,entityType:'vehicle_hold',entityId:ended.id,hold:ended,saleId:actor});
        if(typeof onVehicleReleased==='function' && ref.variant_id && ref.color_id) {
          await onVehicleReleased(client,{variantId:ref.variant_id,colorId:ref.color_id,vehicleId:ref.vehicle_id,actor});
        }
        return {data:holdDto(ended)};
      }});
      await auth(actor,'cancel');
      if (!await store.readOwned(db,holdId,actor)) throw new ApiError(404,'NOT_FOUND','Khong tim thay luot giu xe.');
      return result;
    },
    async active(actor) {
      await auth(actor,'start');
      if (typeof store.overdueOwned === 'function') {
        const overdue = await store.overdueOwned(actor);
        for (const holdId of overdue) {
          try { await expireOne(holdId); } catch { /* best-effort */ }
        }
      }
      const rows = typeof store.activeOwned === 'function' ? await store.activeOwned(db, actor) : [];
      return {
        data: rows.map(h => ({
          ...holdDto(h),
          vehicleInternalCode: h.vehicle_internal_code ?? null,
          variantId: h.variant_id ?? null,
          colorId: h.color_id ?? null,
          serverTime: iso(h.checked_at),
        })),
      };
    },
    /** Caller must already hold order row lock; never invoke after locking vehicle first. */
    async attachToLockedOrder(client,{actor,order,holdId}) {
      await auth(actor,'start'); requireId(holdId); requireId(order?.id,'orderId');
      if(order.sale_id!==actor) throw new ApiError(404,'NOT_FOUND','Khong tim thay luot giu xe.');
      const ref=await store.reference(client,holdId);
      if(!ref) throw new ApiError(404,'NOT_FOUND','Khong tim thay luot giu xe.');
      const vehicle=await store.lockVehicle(client,ref.vehicle_id);
      const hold=await store.lockHold(client,holdId);
      if(!vehicle || !hold || hold.sale_id!==actor || hold.vehicle_id!==vehicle.id) throw new ApiError(404,'NOT_FOUND','Khong tim thay luot giu xe.');
      if(hold.ended_at || hold.expired) throw new ApiError(409,'HOLD_EXPIRED','Luot giu xe da het han.');
      if(hold.order_id && hold.order_id!==order.id) throw new ApiError(409,'HOLD_ALREADY_ATTACHED','Luot giu da gan don khac.');
      if(vehicle.variant_id!==order.variant_id || vehicle.color_id!==order.color_id) throw new ApiError(422,'BUSINESS_RULE_UNMET','Cau hinh xe khong khop don.');
      if(hold.order_id===order.id) return hold;
      const attached=await store.attach(client,holdId,order.id);
      if(!attached) throw new ApiError(409,'HOLD_EXPIRED','Luot giu xe da het han.');
      await recordEvent(client,{type:'vehicle_hold.attached',actor,entityType:'vehicle_hold',entityId:attached.id,hold:attached,orderId:order.id,saleId:actor});
      return attached;
    },
    expireOne,
    async sweep(limit=100) {
      if(!Number.isInteger(limit)||limit<1||limit>500) throw new TypeError('Invalid sweep limit');
      const ids=await store.expiredCandidates(limit); let expired=0,failed=0;
      for(const id of ids) {
        try { if(await expireOne(id)) expired++; }
        catch { failed++; }
      }
      return {examined:ids.length,expired,failed};
    },
  };
}
module.exports={createHoldService,holdDto};
