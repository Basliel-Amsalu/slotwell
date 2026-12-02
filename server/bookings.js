import {hash} from './auth.js';
import {HttpError,bookingInput} from './validation.js';
export const bookingJSON = row => ({id:row.id,resourceId:row.resource_id,title:row.title,start:row.start_minute,end:row.end_minute,status:row.status,version:row.version,createdAt:row.created_at});
export async function reserve(db,auth,input,now) {
  const payloadHash=await hash(JSON.stringify([input.resourceId,input.title,input.start,input.end]));
  const find=()=>db.prepare('SELECT * FROM bookings WHERE workspace_id=? AND request_key=?').bind(auth.id,input.requestKey).first();
  const existing=await find();
  if(existing) {
    if(existing.request_hash!==payloadHash) throw new HttpError(409,'That request key was used for different booking details. Start a new reservation.');
    return {booking:bookingJSON(existing),replayed:true};
  }
  // Acknowledge an identical committed request even if its start time has passed.
  // Only a genuinely new reservation must satisfy the current future window.
  bookingInput(input,now);
  const room=await db.prepare('SELECT id FROM resources WHERE id=? AND workspace_id=?').bind(input.resourceId,auth.id).first();
  if(!room) throw new HttpError(404,'Room not found in this workspace.');
  const id=crypto.randomUUID(), prepare=(sql,...params)=>db.prepare(sql).bind(...params);
  const statements=[prepare(`INSERT INTO bookings(id,workspace_id,resource_id,title,start_minute,end_minute,request_key,request_hash,created_at)
    SELECT ?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM bookings WHERE workspace_id=?)<200
    AND NOT EXISTS(SELECT 1 FROM bookings WHERE workspace_id=? AND request_key=?)`,id,auth.id,input.resourceId,input.title,input.start,input.end,input.requestKey,payloadHash,now,auth.id,auth.id,input.requestKey)];
  for(let minute=input.start;minute<input.end;minute+=30) statements.push(prepare('INSERT INTO booking_slots(workspace_id,resource_id,minute,booking_id) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM bookings WHERE id=?)',auth.id,input.resourceId,minute,id,id));
  statements.push(prepare("INSERT INTO activity(id,workspace_id,booking_id,kind,created_at) SELECT ?,?,?,'reserved',? WHERE EXISTS(SELECT 1 FROM bookings WHERE id=?)",crypto.randomUUID(),auth.id,id,now,id));
  try { await db.batch(statements); }
  catch(error) {
    // Map only the known slot uniqueness conflict. Other failures stay generic.
    if(String(error.message).includes('UNIQUE constraint failed: booking_slots.resource_id, booking_slots.minute')) throw new HttpError(409,'That room was just reserved for part of this time. Refresh and choose another slot.');
    throw error;
  }
  const row=await find();
  if(!row) throw new HttpError(409,'This workspace has reached its 200-reservation limit.');
  if(row.request_hash!==payloadHash) throw new HttpError(409,'That request key was used for different booking details.');
  return {booking:bookingJSON(row),replayed:row.id!==id};
}
export async function cancelBooking(db,auth,id,version,now) {
  const prepare=(sql,...params)=>db.prepare(sql).bind(...params);
  const row=await db.prepare('SELECT id FROM bookings WHERE workspace_id=? AND id=?').bind(auth.id,id).first();
  if(!row) throw new HttpError(404,'Reservation not found in this workspace.');
  const results=await db.batch([
    prepare(`INSERT INTO activity(id,workspace_id,booking_id,kind,created_at)
      SELECT ?,?,?,'canceled',? WHERE EXISTS(SELECT 1 FROM bookings WHERE workspace_id=? AND id=? AND status='confirmed' AND version=?)`,crypto.randomUUID(),auth.id,id,now,auth.id,id,version),
    prepare("UPDATE bookings SET status='canceled',version=version+1 WHERE workspace_id=? AND id=? AND version=? AND status='confirmed'",auth.id,id,version),
    prepare("DELETE FROM booking_slots WHERE workspace_id=? AND booking_id=? AND EXISTS(SELECT 1 FROM bookings WHERE workspace_id=? AND id=? AND status='canceled')",auth.id,id,auth.id,id),
  ]);
  if(!results[1].meta.changes) throw new HttpError(409,'This reservation changed. Refresh before trying again.');
  return bookingJSON(await db.prepare('SELECT * FROM bookings WHERE workspace_id=? AND id=?').bind(auth.id,id).first());
}
