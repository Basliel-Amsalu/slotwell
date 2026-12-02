import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker from '../server/worker.js';
import {createDatabase} from '../scripts/sqlite-adapter.mjs';
import {bookingInput} from '../server/validation.js';
const NOW=Date.parse('2026-12-02T07:00:00.000Z');
const day=Math.floor((NOW/60000+180)/1440)+1;
const start=day*1440-180+14*60;
function client(db,clock=()=>NOW) {
  let cookie='';
  const send=async(path='/api/bootstrap',method='GET',body,headers={})=>{
    const response=await worker.fetch(new Request('https://slotwell.test'+path,{method,headers:{...(cookie?{cookie}:{}),...(body===undefined?{}:{'content-type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB:db,NOW:clock});
    if(response.headers.get('set-cookie')) cookie=response.headers.get('set-cookie').split(';')[0];
    return {response,data:await response.json()};
  }; return send;
}
const fixture=async t=>{const db=createDatabase();t.after(()=>db.close());const owner=client(db);const init=await owner();return {db,owner,state:init.data,init};};
const booking=(state,extra={})=>({resourceId:state.resources[0].id,title:'Planning session',start,end:start+60,requestKey:crypto.randomUUID(),...extra});
const count=async(db,table)=>(await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n;

test('bootstrap creates a bounded demo with secure opaque cookies and hashed sessions',async t=>{
  const {db,state,init}=await fixture(t);
  assert.equal(state.role,'owner');assert.equal(state.resources.length,3);assert.equal(state.bookings.length,2);
  assert.match(init.response.headers.get('set-cookie'),/HttpOnly; SameSite=Strict; Max-Age=604800; Secure/);
  const token=init.response.headers.get('set-cookie').split(';')[0].split('=')[1];
  const row=await db.prepare('SELECT * FROM sessions').first();assert.notEqual(row.token_hash,token);
  assert.equal(JSON.stringify(state).includes(row.token_hash),false);assert.equal('workspace_id' in state,false);
});
test('whole-slot EAT windows, future dates, title bounds and request fields are enforced',async t=>{
  const {owner,state}=await fixture(t);
  for(const bad of [
    {start:start+1},{end:start},{end:start+240},{start:start-420,end:start-360},
    {start:start+7*1440,end:start+7*1440+60},{start:Math.floor(NOW/60000)-60,end:Math.floor(NOW/60000)},
    {title:' '},{title:'x'.repeat(71)},{title:'unsafe\nline'},{role:'owner'},
    {workspace_id:'foreign'},{requestKey:'guess'},
  ]) assert.equal((await owner('/api/bookings','POST',booking(state,bad))).response.status,400,JSON.stringify(bad));
  assert.equal(bookingInput(booking(state,{title:'Team 🌿'}),NOW).title,'Team 🌿');
});
test('reservation and all occupied slots plus one activity event persist together',async t=>{
  const {db,owner,state}=await fixture(t), before=await count(db,'activity');
  const created=await owner('/api/bookings','POST',booking(state));
  assert.equal(created.response.status,201);assert.equal(created.data.booking.version,1);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM booking_slots WHERE booking_id=?').bind(created.data.booking.id).first()).n,2);
  assert.equal(await count(db,'activity'),before+1);
  assert.ok((await owner('/api/state')).data.bookings.some(b=>b.id===created.data.booking.id));
});
test('overlap uniqueness rolls back a partially inserted slot batch and activity',async t=>{
  const {db,owner,state}=await fixture(t);
  await owner('/api/bookings','POST',booking(state,{start:start+30,end:start+90}));
  const counts=await Promise.all(['bookings','booking_slots','activity'].map(x=>count(db,x)));
  assert.equal((await owner('/api/bookings','POST',booking(state))).response.status,409);
  assert.deepEqual(await Promise.all(['bookings','booking_slots','activity'].map(x=>count(db,x))),counts);
  assert.equal((await owner('/api/bookings','POST',booking(state,{start,end:start+30}))).response.status,201);
});
test('adjacent intervals and parallel rooms are valid, concurrent overlapping requests have one winner',async t=>{
  const {owner,state}=await fixture(t);
  const responses=await Promise.all([owner('/api/bookings','POST',booking(state)),owner('/api/bookings','POST',booking(state))]);
  assert.deepEqual(responses.map(r=>r.response.status).sort(),[201,409]);
  assert.equal((await owner('/api/bookings','POST',booking(state,{start:start+60,end:start+90}))).response.status,201);
  assert.equal((await owner('/api/bookings','POST',booking(state,{resourceId:state.resources[1].id}))).response.status,201);
});
test('replayed and concurrent identical request keys create exactly one reservation',async t=>{
  const {db,owner,state}=await fixture(t), input=booking(state), before=await count(db,'activity');
  const responses=await Promise.all([owner('/api/bookings','POST',input),owner('/api/bookings','POST',input)]);
  assert.deepEqual(responses.map(r=>r.response.status).sort(),[200,201]);
  assert.equal(responses[0].data.booking.id,responses[1].data.booking.id);
  assert.equal(await count(db,'activity'),before+1);
  const retry=await owner('/api/bookings','POST',input);assert.equal(retry.data.replayed,true);
  assert.equal((await owner('/api/bookings','POST',{...input,title:'Different'})).response.status,409);
});
test('cancel is version-safe, releases slots, retains history and emits one event',async t=>{
  const {db,owner,state}=await fixture(t), created=(await owner('/api/bookings','POST',booking(state))).data.booking;
  const before=await count(db,'activity');
  assert.equal((await owner(`/api/bookings/${created.id}/cancel`,'POST',{version:2})).response.status,409);
  const results=await Promise.all([owner(`/api/bookings/${created.id}/cancel`,'POST',{version:1}),owner(`/api/bookings/${created.id}/cancel`,'POST',{version:1})]);
  assert.deepEqual(results.map(r=>r.response.status).sort(),[200,409]);
  assert.equal(await count(db,'activity'),before+1);
  const saved=(await owner('/api/state')).data.bookings.find(b=>b.id===created.id);assert.equal(saved.status,'canceled');assert.equal(saved.version,2);
  assert.equal((await owner('/api/bookings','POST',booking(state))).response.status,201);
});
test('known room, booking and invite IDs cannot cross workspace boundaries',async t=>{
  const {db,owner,state}=await fixture(t), other=client(db), otherState=(await other()).data;
  const created=(await owner('/api/bookings','POST',booking(state))).data.booking;
  const invite=(await owner('/api/invites','POST',{})).data;
  assert.equal((await other('/api/bookings','POST',booking(otherState,{resourceId:state.resources[0].id}))).response.status,404);
  assert.equal((await other(`/api/bookings/${created.id}/cancel`,'POST',{version:1})).response.status,404);
  assert.equal((await other(`/api/invites/${invite.id}/revoke`,'POST',{})).response.status,404);
  assert.equal((await other('/api/state')).data.bookings.some(b=>b.id===created.id),false);
});
test('guest links are hashed, role-limited, and existing owners cannot be silently downgraded',async t=>{
  const {db,owner,state}=await fixture(t), invite=(await owner('/api/invites','POST',{})).data;
  const stored=await db.prepare('SELECT token_hash FROM invites WHERE id=?').bind(invite.id).first();assert.notEqual(stored.token_hash,invite.token);
  const guest=client(db), joined=await guest('/api/join','POST',{token:invite.token});
  assert.equal(joined.data.role,'viewer');assert.equal(joined.data.invites.length,0);assert.equal(joined.data.activity.length,0);
  assert.equal((await guest('/api/bookings','POST',booking(state))).response.status,403);
  assert.equal((await guest('/api/invites','POST',{})).response.status,403);
  assert.equal((await guest(`/api/bookings/${state.bookings[0].id}/cancel`,'POST',{version:1})).response.status,403);
  assert.equal((await owner('/api/join','POST',{token:invite.token})).response.status,409);
  assert.equal((await owner()).data.role,'owner');
});
test('revocation blocks existing guest sessions and future joins, without affecting owner',async t=>{
  const {db,owner}=await fixture(t), guest=client(db), invite=(await owner('/api/invites','POST',{})).data;
  await guest('/api/join','POST',{token:invite.token});
  assert.equal((await owner(`/api/invites/${invite.id}/revoke`,'POST',{})).response.status,200);
  assert.equal((await guest('/api/state')).response.status,401);assert.equal((await guest()).response.status,401);
  assert.equal((await client(db)('/api/join','POST',{token:invite.token})).response.status,404);
  assert.equal((await owner()).response.status,200);
});
test('guest expiry and workspace expiry are checked against server time',async t=>{
  const db=createDatabase();t.after(()=>db.close());let clock=NOW;
  const owner=client(db,()=>clock), guest=client(db,()=>clock);await owner();
  const invite=(await owner('/api/invites','POST',{})).data;await guest('/api/join','POST',{token:invite.token});
  clock+=86400001;assert.equal((await guest('/api/state')).response.status,401);assert.equal((await owner()).response.status,200);
  clock=NOW+604800001;assert.equal((await owner()).response.status,401);
  const fresh=client(db,()=>clock);assert.equal((await fresh()).response.status,200);
  assert.equal(await count(db,'workspaces'),1); // Expired resources, bookings, slots and sessions cascade cleanly.
});
test('three active invite cap and ten sessions per link are enforced in their inserts',async t=>{
  const {db,owner}=await fixture(t), invite=(await owner('/api/invites','POST',{})).data;
  await owner('/api/invites','POST',{});await owner('/api/invites','POST',{});
  assert.equal((await owner('/api/invites','POST',{})).response.status,409);
  for(let i=0;i<10;i++) assert.equal((await client(db)('/api/join','POST',{token:invite.token})).response.status,200);
  assert.equal((await client(db)('/api/join','POST',{token:invite.token})).response.status,409);
});
test('write protection, streamed byte limits and unauthenticated access fail safely',async t=>{
  const {db,owner,state}=await fixture(t);
  assert.equal((await owner('/api/bookings','POST',booking(state),{origin:'https://elsewhere.test'})).response.status,403);
  assert.equal((await owner('/api/bookings','POST',booking(state),{'sec-fetch-site':'cross-site'})).response.status,403);
  assert.equal((await owner('/api/bookings','POST',booking(state),{'content-type':'text/plain'})).response.status,415);
  assert.equal((await owner('/api/bookings','POST',booking(state,{title:'x'.repeat(5000)}))).response.status,413);
  assert.equal((await client(db)('/api/state')).response.status,401);
  assert.equal((await owner('/api/new','POST',{})).response.status,409);
  assert.equal((await owner('/api/unknown')).response.status,404);
});
test('an activity write failure rolls back the reservation and every slot',async t=>{
  const {db,owner,state}=await fixture(t);
  await db.prepare("CREATE TRIGGER fail_test_activity BEFORE INSERT ON activity BEGIN SELECT RAISE(ABORT,'test activity failure'); END").run();
  const before=await Promise.all(['bookings','booking_slots','activity'].map(x=>count(db,x)));
  const result=await owner('/api/bookings','POST',booking(state));
  assert.equal(result.response.status,500);assert.equal(result.data.error.includes('test activity'),false);
  assert.deepEqual(await Promise.all(['bookings','booking_slots','activity'].map(x=>count(db,x))),before);
});
test('replaying a canceled request cannot resurrect its reservation',async t=>{
  const {db,owner,state}=await fixture(t), input=booking(state);
  const created=(await owner('/api/bookings','POST',input)).data.booking;
  await owner(`/api/bookings/${created.id}/cancel`,'POST',{version:1});
  const replay=await owner('/api/bookings','POST',input);assert.equal(replay.response.status,200);assert.equal(replay.data.booking.status,'canceled');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM booking_slots WHERE booking_id=?').bind(created.id).first()).n,0);
});
test('the booking cap includes canceled history and blocks insertion without side effects',async t=>{
  const {db,owner,state}=await fixture(t), workspace=(await db.prepare('SELECT id FROM workspaces').first()).id;
  for(let i=0;i<198;i++)await db.prepare(`INSERT INTO bookings(id,workspace_id,resource_id,title,start_minute,end_minute,status,request_key,request_hash,created_at)
    VALUES(?,?,?,?,?,?,'canceled',?,?,?)`).bind(crypto.randomUUID(),workspace,state.resources[0].id,'Canceled fixture',start,start+30,crypto.randomUUID(),'fixture',NOW).run();
  const before=await count(db,'booking_slots');assert.equal((await owner('/api/bookings','POST',booking(state))).response.status,409);
  assert.equal(await count(db,'bookings'),200);assert.equal(await count(db,'booking_slots'),before);
});
test('workspace capacity denies a new demo without orphaned rooms or sessions',async t=>{
  const db=createDatabase();t.after(()=>db.close());
  for(let i=0;i<100;i++)await db.prepare('INSERT INTO workspaces(id,expires_at,created_at) VALUES(?,?,?)').bind(crypto.randomUUID(),NOW+604800000,NOW).run();
  assert.equal((await client(db)()).response.status,503);
  assert.equal(await count(db,'workspaces'),100);assert.equal(await count(db,'resources'),0);assert.equal(await count(db,'sessions'),0);
});
test('an identical committed request is acknowledged even after its start time',async t=>{
  const db=createDatabase();t.after(()=>db.close());let now=NOW;
  const owner=client(db,()=>now), state=(await owner()).data, input=booking(state);
  const first=(await owner('/api/bookings','POST',input)).data.booking;
  now=start*60000+60000;
  const replay=await owner('/api/bookings','POST',input);
  assert.equal(replay.response.status,200);assert.equal(replay.data.booking.id,first.id);
  assert.equal((await owner('/api/bookings','POST',{...input,requestKey:crypto.randomUUID()})).response.status,400);
});
