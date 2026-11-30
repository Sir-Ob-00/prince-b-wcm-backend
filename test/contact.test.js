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
 for(const patch of [{email:'bad\r\nBcc: x@y.com'},{message:'x'.repeat(5001)},{phone:'abc'},{name:''}]) await request(a).post('/contact').send({...valid,...patch}).expect(400);
 assert.equal(calls,1);
 await request(a).post('/contact').set('Origin','https://evil.test').send(valid).expect(403);
});
test('failures return retry response and submissions are limited',async()=>{
 const a=app(async()=>{throw new Error('secret provider details');},{limit:1});
 const r=await request(a).post('/contact').send(valid).expect(503); assert(!JSON.stringify(r.body).includes('secret'));
 await request(a).post('/contact').send(valid).expect(429);
});
test('Gmail refresh, fixed recipient, Reply-To, UTF-8 MIME and token reuse',async()=>{
 const calls=[]; const sender=createGmailSender({clientId:'id',clientSecret:'secret',refreshToken:'refresh',from:'sender@gmail.com',fetchImpl:async(url,options)=>{
 calls.push({url,options});return {ok:true,status:200,json:async()=>url.includes('/token')?{access_token:'access',expires_in:3600}:{id:'accepted'}};
 }});
 await sender(valid);await sender(valid);assert.equal(calls.length,3);
 assert.equal(calls[0].options.body.get('grant_type'),'refresh_token');
 const mime=Buffer.from(JSON.parse(calls[1].options.body).raw,'base64url').toString();
 assert.match(mime,/To: info@princebrealty.com\r\nReply-To: visitor@example.com/);
 assert.match(Buffer.from(mime.split('\r\n\r\n')[1],'base64').toString(),/Visitor É/);
});
test('token and Gmail failures never report success',async()=>{
 for(const failToken of [true,false]) {
 const sender=createGmailSender({clientId:'id',clientSecret:'secret',refreshToken:'refresh',from:'sender@gmail.com',fetchImpl:async(url)=>({ok:url.includes('/token')&&!failToken,status:503,json:async()=>({access_token:'x',expires_in:3600})})});
 await assert.rejects(sender(valid));
 }
});

