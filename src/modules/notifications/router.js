const express=require('express');const {ApiError}=require('../../shared/errors');const {empty}=require('./validation');
function createNotificationsRouter({notifications,audit,authenticate,verifyCsrf}){
 if(!notifications||!audit||[authenticate,verifyCsrf].some(x=>typeof x!=='function'))throw new TypeError('Notifications security dependencies required');
 const router=express.Router();router.use(authenticate);
 router.get('/notifications',async(req,res)=>res.json(await notifications.list(req.auth.user,req.query)));
 router.get('/notifications/unread-count',async(req,res)=>res.json({data:await notifications.count(req.auth.user)}));
 router.get('/notifications/events',(_req,_res,next)=>next(new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Realtime chua duoc cau hinh.')));
 router.post('/notifications/read-all',verifyCsrf,async(req,res)=>{empty(req.body);res.json({data:await notifications.readAll(req.auth.user)});});
 router.post('/notifications/:id/read',verifyCsrf,async(req,res)=>{empty(req.body);res.json({data:await notifications.read(req.auth.user,req.params.id)});});
 router.get('/audit-logs',async(req,res)=>res.json(await audit.list(req.auth.user,req.query)));
 return router;
}
module.exports={createNotificationsRouter};
