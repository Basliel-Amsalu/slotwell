import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createServer as createViteServer} from 'vite';
import worker from '../server/worker.js';
import {createDatabase} from './sqlite-adapter.mjs';
await mkdir(new URL('../.data/',import.meta.url),{recursive:true});
const db=createDatabase(fileURLToPath(new URL('../.data/slotwell.sqlite',import.meta.url)));
const vite=await createViteServer({server:{middlewareMode:true},appType:'spa'});
const port=4184;
const server=createServer(async(req,res)=>{
  if(!req.url.startsWith('/api/'))return vite.middlewares(req,res);
  try{
    const request=new Request(`http://127.0.0.1:${port}${req.url}`,{method:req.method,headers:req.headers,...(!['GET','HEAD'].includes(req.method)?{body:Readable.toWeb(req),duplex:'half'}:{})});
    const response=await worker.fetch(request,{DB:db});res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(500);res.end('Local server error');}
});
server.listen(port,'127.0.0.1',()=>console.log(`Slotwell: http://127.0.0.1:${port}`));
process.on('SIGINT',()=>server.close(async()=>{await vite.close();db.close();process.exit(0);}));
