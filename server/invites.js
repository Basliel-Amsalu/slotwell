import {token,hash,cookie,authenticate} from './auth.js';
import {HttpError} from './validation.js';
export async function issueInvite(db,auth,now) {
  const id=crypto.randomUUID(), raw=token(), expires=Math.min(auth.expires_at,now+86400000);
  const result=await db.prepare(`INSERT INTO invites(id,workspace_id,token_hash,expires_at,created_at)
    SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM invites WHERE workspace_id=? AND revoked=0 AND expires_at>?)<3
    AND (SELECT COUNT(*) FROM invites WHERE workspace_id=?)<30`).bind(id,auth.id,await hash(raw),expires,now,auth.id,now,auth.id).run();
  if(!result.meta.changes) throw new HttpError(409,'This demo allows three active guest links and thirty links total. Revoke an active link or wait for expiry.');
  return {id,token:raw,expiresAt:expires};
}
export async function revokeInvite(db,auth,id) {
  const result=await db.prepare('UPDATE invites SET revoked=1 WHERE id=? AND workspace_id=? AND revoked=0').bind(id,auth.id).run();
  if(!result.meta.changes) throw new HttpError(404,'Active guest link not found.');
  return {revoked:true};
}
export async function joinInvite(request,db,raw,now) {
  if(typeof raw!=='string'||!/^[a-f0-9]{64}$/.test(raw)) throw new HttpError(400,'A valid guest-link token is required.');
  const current=await authenticate(request,db,now);
  if(current?.role==='owner') throw new HttpError(409,'This browser holds owner access. Open the guest link in a different browser profile to preserve it.');
  const invite=await db.prepare(`SELECT i.id,i.workspace_id,i.expires_at,w.expires_at AS workspace_expiry FROM invites i
    JOIN workspaces w ON w.id=i.workspace_id WHERE i.token_hash=? AND i.revoked=0 AND i.expires_at>? AND w.expires_at>?`).bind(await hash(raw),now,now).first();
  if(!invite) throw new HttpError(404,'This guest link has expired or been revoked.');
  if(current?.role==='viewer'&&current.invite_id===invite.id) return {auth:current};
  const session=token(), expires=Math.min(invite.expires_at,invite.workspace_expiry);
  // Recheck validity in the insertion, including a revoke racing the earlier read.
  const result=await db.prepare(`INSERT INTO sessions(token_hash,workspace_id,role,invite_id,expires_at)
    SELECT ?,?,'viewer',?,? WHERE EXISTS(SELECT 1 FROM invites WHERE id=? AND revoked=0 AND expires_at>?)
    AND (SELECT COUNT(*) FROM sessions WHERE invite_id=? AND expires_at>?)<10`).bind(await hash(session),invite.workspace_id,invite.id,expires,invite.id,now,invite.id,now).run();
  if(!result.meta.changes) throw new HttpError(409,'This guest link is unavailable or has reached ten active guest sessions.');
  return {auth:{id:invite.workspace_id,role:'viewer',invite_id:invite.id,expires_at:invite.workspace_expiry},cookie:cookie(request,session,Math.max(1,Math.floor((expires-now)/1000)))};
}
