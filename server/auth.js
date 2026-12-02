import {HttpError} from './validation.js';
export const token = () => [...crypto.getRandomValues(new Uint8Array(32))].map(n=>n.toString(16).padStart(2,'0')).join('');
export const hash = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(n=>n.toString(16).padStart(2,'0')).join('');
export function cookie(request, raw, seconds) {
  return `slotwell_session=${raw}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${new URL(request.url).protocol==='https:'?'; Secure':''}`;
}
export function cookieToken(request) { return request.headers.get('cookie')?.match(/(?:^|;\s*)slotwell_session=([a-f0-9]{64})(?:;|$)/)?.[1] || null; }
export async function authenticate(request,db,now) {
  const raw=cookieToken(request); if(!raw) return null;
  return db.prepare(`SELECT s.workspace_id AS id,s.role,s.invite_id,w.expires_at
    FROM sessions s JOIN workspaces w ON w.id=s.workspace_id
    LEFT JOIN invites i ON i.id=s.invite_id AND i.workspace_id=s.workspace_id
    WHERE s.token_hash=? AND s.expires_at>? AND w.expires_at>?
    AND (s.role='owner' OR (i.revoked=0 AND i.expires_at>?))`).bind(await hash(raw),now,now,now).first();
}
export function requireOwner(auth) { if(auth.role!=='owner') throw new HttpError(403,'Guest access is read-only. Ask the workspace owner to make changes.'); }
export async function createWorkspace(request,db,now) {
  const id=crypto.randomUUID(), raw=token(), expires=now+604800000;
  const roomInfo=[['Cedar studio',8,'A bright room for group work.'],['Workshop',12,'Space for a bigger conversation.'],['Focus booth',2,'A quiet corner for two.']];
  const rooms=roomInfo.map(([name,capacity,description])=>({id:crypto.randomUUID(),name,capacity,description}));
  const prepare=(sql,...params)=>db.prepare(sql).bind(...params);
  const statements=[
    prepare('DELETE FROM workspaces WHERE expires_at<=?',now),
    prepare('INSERT INTO workspaces(id,expires_at,created_at) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM workspaces)<100',id,expires,now),
    ...rooms.map(r=>prepare('INSERT INTO resources(id,workspace_id,name,capacity,description) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workspaces WHERE id=?)',r.id,id,r.name,r.capacity,r.description,id)),
    prepare("INSERT INTO sessions(token_hash,workspace_id,role,expires_at) SELECT ?,?,'owner',? WHERE EXISTS(SELECT 1 FROM workspaces WHERE id=?)",await hash(raw),id,expires,id),
  ];
  const tomorrow=Math.floor((now/60000+180)/1440)+1;
  for(const [roomIndex,hour,title] of [[0,9,'Sample: design catch-up'],[1,11,'Sample: makers session']]) {
    const bookingId=crypto.randomUUID(), start=tomorrow*1440-180+hour*60, end=start+60;
    statements.push(prepare(`INSERT INTO bookings(id,workspace_id,resource_id,title,start_minute,end_minute,request_key,request_hash,created_at)
      SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workspaces WHERE id=?)`,bookingId,id,rooms[roomIndex].id,title,start,end,crypto.randomUUID(),'sample',now,id));
    for(let minute=start;minute<end;minute+=30) statements.push(prepare('INSERT INTO booking_slots(workspace_id,resource_id,minute,booking_id) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM bookings WHERE id=?)',id,rooms[roomIndex].id,minute,bookingId,bookingId));
    statements.push(prepare("INSERT INTO activity(id,workspace_id,booking_id,kind,created_at) SELECT ?,?,?,'reserved',? WHERE EXISTS(SELECT 1 FROM bookings WHERE id=?)",crypto.randomUUID(),id,bookingId,now,bookingId));
  }
  const result=await db.batch(statements);
  if(!result[1].meta.changes) throw new HttpError(503,'The demo workspace limit is reached. Try again after older demos expire.');
  return {auth:{id,role:'owner',expires_at:expires},cookie:cookie(request,raw,604800)};
}
