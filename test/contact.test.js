import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createContactRouter } from '../src/routes/contact.routes.js';
import { createGmailSender } from '../src/services/contact.js';
const valid = {name:'Visitor É',phone:'+233 54 017 9637',email:'visitor@example.com',message:'Please contact me about a house.'};
function app(send, options={}) { const a=express(); a.use(express.json()); a.use('/contact',createContactRouter(send,{origins:['https://jaydeladem.github.io'],...options})); return a; }
test('valid request waits for send; invalid fields and origin never send',async()=>{
 let calls=0; const a=app(async()=>{calls++;},{limit:20});
 await request(a).post('/contact').set('Origin','https://jaydeladem.github.io').send(valid).expect(200,{success:true});
 for(const patch of [{email:'bad\r\nBcc: x@y.com'},{message:'x'.repeat(5001)},{phone:'abc'},{name:''},{to:'attacker@example.com'},{CONTACT_EMAIL_TO:'attacker@example.com'}]) await request(a).post('/contact').send({...valid,...patch}).expect(400);
 assert.equal(calls,1);
 await request(a).post('/contact').set('Origin','https://evil.test').send(valid).expect(403);
});
test('failures return retry response and submissions are limited',async()=>{
 const a=app(async()=>{throw new Error('secret provider details');},{limit:1});
 const r=await request(a).post('/contact').send(valid).expect(503); assert(!JSON.stringify(r.body).includes('secret'));
 await request(a).post('/contact').send(valid).expect(429);
});
test('Gmail refresh, configured recipient, From, Reply-To, UTF-8 MIME and token reuse',async()=>{
 const calls=[]; const sender=createGmailSender({clientId:'id',clientSecret:'secret',refreshToken:'refresh',from:'sender@gmail.com',to:'princebrealty@gmail.com',fetchImpl:async(url,options)=>{
 calls.push({url,options});return {ok:true,status:200,json:async()=>url.includes('/token')?{access_token:'access',expires_in:3600}:{id:'accepted'}};
 }});
 await sender(valid);await sender(valid);assert.equal(calls.length,3);
 assert.equal(calls[0].options.body.get('grant_type'),'refresh_token');
 const mime=Buffer.from(JSON.parse(calls[1].options.body).raw,'base64url').toString();
 assert.match(mime,/From: sender@gmail.com\r\nTo: princebrealty@gmail.com\r\nReply-To: visitor@example.com/);
 const [headers, encodedBody] = mime.split('\r\n\r\n');
 assert.equal(headers.split('\r\n').filter(line=>line.startsWith('Reply-To:')).length,1);
 assert.match(headers,/^Reply-To: visitor@example\.com$/m);
 assert.match(headers,/^Content-Type: text\/plain; charset=UTF-8$/m);
 assert.equal(Buffer.from(encodedBody,'base64').toString(),
  `New website inquiry\n\nName: ${valid.name}\nEmail: ${valid.email}\nPhone: ${valid.phone}\n\nMessage:\n${valid.message}`);
});
test('token and Gmail failures never report success',async()=>{
 for(const failToken of [true,false]) {
 const sender=createGmailSender({clientId:'id',clientSecret:'secret',refreshToken:'refresh',from:'sender@gmail.com',to:'princebrealty@gmail.com',fetchImpl:async(url)=>({ok:url.includes('/token')&&!failToken,status:503,json:async()=>({access_token:'x',expires_in:3600})})});
 await assert.rejects(sender(valid));
 }
});


test('503 logs identify configuration, OAuth and Gmail stages without sensitive payloads',async()=>{
 const credentials={clientId:'private-client',clientSecret:'private-secret',refreshToken:'private-refresh',from:'sender@gmail.com',to:'princebrealty@gmail.com'};
 const response=(status,body)=>({ok:status===200,status,json:async()=>body});
 const cases=[
  {options:{...credentials,refreshToken:''},expected:{stage:'configuration',missingVariables:['GOOGLE_REFRESH_TOKEN']}},
  {options:{...credentials,from:'bad sender'},expected:{stage:'configuration',reason:'invalid_GMAIL_FROM'}},
  {fetch:async()=>response(400,{error:'invalid_grant',error_description:'private-secret visitor@example.com'}),expected:{stage:'oauth_token_refresh',httpStatus:400,googleError:'invalid_grant'}},
  {fetch:async(url)=>url.includes('/token')?response(200,{access_token:'private-access',expires_in:3600}):response(403,{error:{code:403,status:'PERMISSION_DENIED',message:valid.message,errors:[{reason:'insufficientPermissions'}]}}),expected:{stage:'gmail_api_send',httpStatus:403,googleCode:403,googleError:'PERMISSION_DENIED',googleReason:'insufficientPermissions'}},
  {fetch:async()=>{throw new DOMException('private-secret','TimeoutError');},expected:{stage:'oauth_token_refresh',reason:'timeout'}},
  {fetch:async(url)=>{if(url.includes('/token'))return response(200,{access_token:'private-access',expires_in:3600});throw new Error('private-refresh');},expected:{stage:'gmail_api_send',reason:'request_failed'}},
  {fetch:async()=>({ok:false,status:502,json:async()=>{throw new Error('private payload');}}),expected:{stage:'oauth_token_refresh',reason:'invalid_response',httpStatus:502}},
  {fetch:async()=>response(400,{error:'private-secret',error_description:valid.message}),expected:{stage:'oauth_token_refresh',httpStatus:400}},
 ];
 for(const c of cases){
  const logs=[];
  const sender=createGmailSender({...credentials,...c.options,fetchImpl:c.fetch||(async()=>{throw new Error('Configuration should prevent HTTP');})});
  const a=app(sender,{logger:{error:(...args)=>logs.push(args)}});
  await request(a).post('/contact').send(valid).expect(503,{error:'Unable to send your message. Please try again.'});
  assert.deepEqual(logs,[['Contact submission failed',c.expected]]);
  const serialized=JSON.stringify(logs);
  for(const secret of [...Object.values(credentials),...Object.values(valid),'private-access']) assert(!serialized.includes(secret));
 }
});

test('missing and invalid recipient return logged 503 before Google requests',async()=>{
 for (const to of [undefined, '', '   ', 'not-an-email', 'princebrealty@gmail.com\r\nBcc: attacker@example.com']) {
  let calls=0;const logs=[];
  const sender=createGmailSender({clientId:'id',clientSecret:'secret',refreshToken:'refresh',from:'sender@gmail.com',to,
   fetchImpl:async()=>{calls++;throw new Error('Should not contact Google');}});
  await request(app(sender,{logger:{error:(...args)=>logs.push(args)}})).post('/contact').send(valid)
   .expect(503,{error:'Unable to send your message. Please try again.'});
  assert.equal(calls,0);
  assert.deepEqual(logs,[['Contact submission failed',to===undefined || !to.trim()
   ? {stage:'configuration',missingVariables:['CONTACT_EMAIL_TO']}
   : {stage:'configuration',reason:'invalid_CONTACT_EMAIL_TO'}]]);
 }
});
