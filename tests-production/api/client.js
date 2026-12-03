'use strict';
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');

function validateBase(value) {
  if (!value) throw new Error('PMF_BASE_URL is required');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('PMF_BASE_URL must be an HTTPS origin without credentials or a path');
  if (/^(localhost|.*\.localhost|127\.|\[::1\]$)/i.test(url.hostname)) throw new Error('PMF_BASE_URL must not point to localhost');
  return url.origin;
}

// No body, tokens, cookies or request headers are ever included in errors.
class Session {
  constructor(base) { this.base=validateBase(base); this.cookie=''; this.csrf=''; this.userId=''; this.roles=[]; }
  async login(username,password) {
    if (!username || !password) throw new Error('A test username and password are required');
    const response=await fetch(`${this.base}/api/v1/auth/login`,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(30000),headers:{origin:this.base,'content-type':'application/json'},body:JSON.stringify({username,password})});
    assert.equal(response.status,200,'Test account login failed');
    const cookies=response.headers.getSetCookie();
    const session=cookies.find(value=>/^(?:__Host-pmf_session|pmf_session)=/.test(value));
    if(!session) throw new Error('Login did not return a session cookie');
    const result=await response.json();
    if(typeof result.data?.csrfToken!=='string'||!result.data?.user?.id)throw new Error('Login response did not contain session details');
    this.cookie=session.split(';',1)[0];this.csrf=result.data.csrfToken;this.userId=result.data.user.id;this.roles=result.data.roles||[];
  }
  async call(method,path,{body,ifMatch,key,omitCsrf=false}={}) {
    if (!path.startsWith('/api/v1/') || path.startsWith('//')) throw new Error('Invalid API path');
    const headers={origin:this.base,cookie:this.cookie};
    if(method!=='GET') { if(!omitCsrf)headers['x-csrf-token']=this.csrf; headers['idempotency-key']=key||randomUUID(); }
    if(ifMatch) headers['if-match']=ifMatch;
    let payload;
    if(body instanceof FormData) payload=body;
    else if(body!==undefined){headers['content-type']='application/json';payload=JSON.stringify(body);}
    const response=await fetch(this.base+path,{method,headers,body:payload,redirect:'manual',signal:AbortSignal.timeout(30000)});
    const contentType=response.headers.get('content-type')||'';
    let json=null;if(contentType.includes('application/json')){try{json=await response.json()}catch{throw new Error(`${method} ${path.split('?')[0]} returned invalid JSON`)}}
    return {status:response.status,data:json?.data,errorCode:json?.error?.code,etag:response.headers.get('etag')};
  }
  async logout(){if(this.cookie&&this.csrf)await this.call('POST','/api/v1/auth/logout',{body:{}}).catch(()=>{});this.cookie='';this.csrf='';}
}

function expectStatus(response,status,step){assert.equal(response.status,status,`${step}: expected HTTP ${status}, got ${response.status}${response.errorCode?` (${response.errorCode})`:''}`);}
function id(response,step){assert.ok(typeof response.data?.id==='string'&&/^[0-9a-f-]{36}$/i.test(response.data.id),`${step}: response missing id`);return response.data.id;}
function etag(response,step){assert.ok(response.etag,`${step}: response missing ETag`);return response.etag;}
function uploadForm(scope,name,mime,bytes){const form=new FormData();form.set('accessScope',scope);form.set('file',new Blob([bytes],{type:mime}),name);return form;}
module.exports={Session,validateBase,expectStatus,id,etag,uploadForm};
