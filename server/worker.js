import {HttpError,readJSON,fields,bookingInput,versionInput,uuid} from './validation.js';
import {authenticate,cookieToken,createWorkspace,requireOwner} from './auth.js';
import {reserve,cancelBooking} from './bookings.js';
import {issueInvite,revokeInvite,joinInvite} from './invites.js';
import {workspaceState} from './state.js';
const json=(body,status=200,cookie)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',...(cookie?{'Set-Cookie':cookie}:{})}});
export default {async fetch(request,env) {
  const url=new URL(request.url), now=env.NOW?env.NOW():Date.now();
  if(!url.pathname.startsWith('/api/')) {
    const response=await env.ASSETS.fetch(request), secured=new Response(response.body,response);
    secured.headers.set('Referrer-Policy','no-referrer');secured.headers.set('X-Content-Type-Options','nosniff');
    secured.headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'");
    return secured;
  }
  if(url.pathname==='/api/health'&&request.method==='GET') return json({status:'ok',service:'Slotwell',storage:'D1',timezone:'EAT (UTC+3)'});
  try {
    if(!env.DB) throw new HttpError(503,'Workspace storage is unavailable.');
    const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
    const path=url.pathname, method=request.method;
    const cancel=path.match(/^\/api\/bookings\/([^/]+)\/cancel$/)?.[1], revoke=path.match(/^\/api\/invites\/([^/]+)\/revoke$/)?.[1];
    const known=['/api/bootstrap','/api/state','/api/new','/api/join','/api/bookings','/api/invites'].includes(path)||cancel||revoke;
    if(!known) throw new HttpError(404,'Endpoint not found.');
    if((['/api/bootstrap','/api/state'].includes(path)&&method!=='GET')||(!['/api/bootstrap','/api/state'].includes(path)&&method!=='POST')) throw new HttpError(405,'Method not supported.');
    if(method==='POST') {
      if((request.headers.get('origin')&&request.headers.get('origin')!==url.origin)||request.headers.get('sec-fetch-site')==='cross-site') throw new HttpError(403,'Cross-site changes are not allowed.');
      if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||'')) throw new HttpError(415,'Use application/json.');
    }
    let auth=await authenticate(request,db,now);
    if(path==='/api/bootstrap') {
      if(auth) return json(await workspaceState(db,auth,now));
      if(cookieToken(request)) throw new HttpError(401,'Workspace access expired or the guest link was revoked.');
      const created=await createWorkspace(request,db,now); return json(await workspaceState(db,created.auth,now),200,created.cookie);
    }
    if(path==='/api/new') {
      fields(await readJSON(request),[]);
      if(auth) throw new HttpError(409,'This browser already has an active workspace.');
      const created=await createWorkspace(request,db,now);return json(await workspaceState(db,created.auth,now),201,created.cookie);
    }
    if(path==='/api/join') {
      const body=await readJSON(request);fields(body,['token']);
      const joined=await joinInvite(request,db,body.token,now);return json(await workspaceState(db,joined.auth,now),200,joined.cookie);
    }
    if(!auth) throw new HttpError(401,'Workspace access expired or the guest link was revoked.');
    if(path==='/api/state') return json(await workspaceState(db,auth,now));
    requireOwner(auth);
    const body=await readJSON(request);
    if(path==='/api/bookings') { const result=await reserve(db,auth,bookingInput(body,now,false),now);return json(result,result.replayed?200:201); }
    if(cancel) { if(!uuid(cancel)) throw new HttpError(404,'Reservation not found.');return json({booking:await cancelBooking(db,auth,cancel,versionInput(body),now)}); }
    if(path==='/api/invites') {fields(body,[]);return json(await issueInvite(db,auth,now),201);}
    if(revoke) {if(!uuid(revoke)) throw new HttpError(404,'Guest link not found.');fields(body,[]);return json(await revokeInvite(db,auth,revoke));}
    throw new HttpError(404,'Endpoint not found.');
  } catch(error) {return json({error:error.status?error.message:'The request could not be completed. Refresh before retrying.'},error.status||500);}
}};
