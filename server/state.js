import {bookingJSON} from './bookings.js';
export async function workspaceState(db,auth,now) {
  const resources=(await db.prepare('SELECT id,name,capacity,description FROM resources WHERE workspace_id=? ORDER BY capacity').bind(auth.id).all()).results;
  const bookings=(await db.prepare(`SELECT * FROM bookings WHERE workspace_id=? ${auth.role==='viewer'?"AND status='confirmed'":''} ORDER BY start_minute`).bind(auth.id).all()).results.map(bookingJSON);
  const invites=auth.role==='owner'?(await db.prepare('SELECT id,expires_at AS expiresAt,revoked,created_at AS createdAt FROM invites WHERE workspace_id=? ORDER BY created_at DESC').bind(auth.id).all()).results:[];
  const activity=auth.role==='owner'?(await db.prepare('SELECT id,booking_id AS bookingId,kind,created_at AS createdAt FROM activity WHERE workspace_id=? ORDER BY created_at DESC LIMIT 30').bind(auth.id).all()).results:[];
  return {role:auth.role,expiresAt:auth.expires_at,serverNow:now,timezone:'EAT (UTC+3)',resources,bookings,invites,activity};
}
