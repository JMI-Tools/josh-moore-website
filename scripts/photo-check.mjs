import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import handler from '../api/photo.js';
process.env.GHL_API_KEY='stub';
process.env.GHL_LOCATION_ID='ZMC6g2k92L4QG28Bxe0x';
const body={firstName:'Test',email:'qa@example.com',utm_source:'facebook',channel:'profile',via:'muse',utm_medium:'comment_dm',utm_content:'photo_01'};
const contact={id:'test',email:body.email,dnd:false,tags:['unrelated'],customFields:[]};
let calls=[],fail=false;
global.fetch=async(url,options)=>{
const data=JSON.parse(options.body);
calls.push([url,data]);
if(url.endsWith('upsert'))return Response.json({contact});
if(url.includes('/workflow/'))return Response.json({succeeded:!fail});
if(data.customFields)for(let {id,field_value} of data.customFields)contact.customFields=[...contact.customFields.filter(f=>f.id!==id),{id,value:field_value}];
if(data.tags)contact.tags.push(...data.tags);
return Response.json({success:true})
};
async function run(b=body,origin='https://www.itsjoshmoore.com'){
calls=[];
let status;
await handler({body:b,headers:{origin,'content-type':'application/json'},method:'POST'},{setHeader(){},status(v){status=v;return this},json(){},end(){}});
return status}
const count=()=>calls.filter(([url])=>url.includes('/workflow/')).length;
assert.equal(await run(body,'https://example.com'),403);
assert.equal(await run({...body,email:''}),400);
assert.equal(await run(),200);assert.equal(count(),1);
assert(contact.tags.includes('newsletter-subscriber')&&contact.tags.includes('source:fb')&&contact.tags.includes('unrelated'));
assert.match(contact.customFields.find(f=>f.id==='F529ry4HAmItjCr1bxQx').value,/facebook.*profile.*muse/);
assert.equal(await run({...body,utm_source:'instagram'}),200);
assert.equal(count(),0);
assert.equal(contact.tags.filter(x=>x==='newsletter-subscriber').length,1);
assert.match(contact.customFields.find(f=>f.id==='F529ry4HAmItjCr1bxQx').value,/facebook/);
assert.match(contact.customFields.find(f=>f.id==='rZ2rKBetsTI6cctQ3Bwo').value,/instagram/);
contact.tags=[];contact.customFields=[];contact.dndSettings={Email:{status:'active'}};
assert.equal(await run(),200);assert.equal(count(),0);assert(!contact.tags.includes('newsletter-subscriber'));
contact.dndSettings={};fail=true;
assert.equal(await run(),502);
assert.equal(await run(),429);
const html=p=>readFileSync('client/public/'+p+'.html','utf8');
const link=html('photo/thank-you').match(/href="\/(r\/[a-f0-9]{32})"/)[1];assert(html(link).includes('/'+link+'/files/'));assert(!html('photo').includes(link));
console.log('Passed: attribution, repeats, opt-out, delivery failure, rate limit and resource routing');
