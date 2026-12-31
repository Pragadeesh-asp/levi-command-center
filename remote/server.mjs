// Loopback task companion. The emulator can connect with adb reverse.
import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes, randomUUID, scryptSync, timingSafeEqual} from 'node:crypto'
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

const token = () => randomBytes(32).toString('hex')
const proof = (pass, salt) => scryptSync(pass,salt,64,{N:32768,r:8,p:3,maxmem:67108864})
const escape = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const html = body => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tasks · LEVI Command Center</title><style>
*{box-sizing:border-box}body{margin:auto;padding:24px 16px;max-width:640px;background:#0e0f10;color:#e8e6e1;font:16px/1.5 system-ui}
h1,h2{font-family:"Arial Narrow",system-ui;text-transform:uppercase;letter-spacing:.03em}h1{font-size:26px}h2{font-size:17px}
small,label{color:#8cc4ff;font-weight:700}section,article{padding:18px;margin:14px 0;border-radius:12px;background:#191b1e;border:1px solid #383c40;overflow-wrap:anywhere}
button,input,textarea{display:block;font:inherit;padding:11px;border:1px solid #54585f;border-radius:8px;margin:6px 0 15px;background:#101214;color:inherit;width:100%}
button{background:#8cc4ff;color:#101214;font-weight:750;cursor:pointer;margin-bottom:0}article p{white-space:pre-wrap}.quiet{background:#24262a;color:#e8e6e1}
</style><main><small>LEVI / COMMAND CENTER</small>${body}</main></html>`

export function companion({folder,dbPath}) {
  if (!existsSync(dbPath)) throw Error('Open Command Center first to initialize its database.')
  const db = new DatabaseSync(dbPath,{timeout:3000})
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000')
  const list = db.prepare('SELECT title,description,status FROM tasks WHERE archived_at IS NULL AND completed_at IS NULL ORDER BY created_at DESC,rowid DESC LIMIT 50')
  const insert = db.prepare('INSERT INTO tasks (id,title,description,status) VALUES (?,?,?,?)')
  mkdirSync(folder,{recursive:true})
  const file=join(folder,'owner.json')
  let profile=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null
  const sessions=new Map(), attempts=[]
  const server=createServer(async(req,res)=>{
    const local=req.headers.host==='127.0.0.1:'+server.address().port && !req.headers['x-forwarded-for'] && !req.headers['tailscale-user-login']
    const origin='http://'+req.headers.host
    const cookie='leviLocal'
    const finish=(status,text='')=>{res.writeHead(status);res.end(text)}
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Type','text/html;charset=utf-8')
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
    // WebView sends a null Origin on form POST with no-referrer.
    // Preserve the origin for our own forms only.
    res.setHeader('Referrer-Policy','same-origin')
    res.setHeader('X-Content-Type-Options','nosniff')
    if(!local) return finish(403)
    const id=req.headers.cookie?.split('; ').find(c=>c.startsWith(cookie+'='))?.slice(cookie.length+1)
    const session=sessions.get(id)
    const valid=session && session.until>Date.now() && session.origin===origin
    const redirect=()=>{res.setHeader('Location','/');finish(303)}
    const setCookie=(value,age)=>res.setHeader('Set-Cookie',cookie+'='+value+'; Path=/; Max-Age='+age+'; HttpOnly; SameSite=Strict')
    try {
      if(req.method==='GET'&&req.url==='/'){
        if(!valid) return finish(200,html(`<section><h1>${profile?'Sign in':'Create owner profile'}</h1><form method="post" action="${profile?'/login':'/setup'}"><label>Profile<input name="name" required maxlength="48" autocomplete="username"></label><label>Password<input name="password" type="password" required minlength="12" maxlength="256" autocomplete="${profile?'current':'new'}-password"></label><button>${profile?'Sign in':'Create profile'}</button></form></section>`))
        const form=action=>'<form method="post" action="/'+action+'"><input type="hidden" name="csrf" value="'+session.csrf+'">'
        return finish(200,html(`<h1>Tasks</h1><small>${escape(profile.name)}</small><section>${form('tasks')}<label>New task<input name="title" required maxlength="180"></label><label>Details<textarea name="details" maxlength="4000"></textarea></label><button>Add to backlog</button></form></section><h2>Recent open tasks</h2>${list.all().map(r=>'<article><small>'+escape(r.status)+'</small><h2>'+escape(r.title)+'</h2><p>'+escape(r.description)+'</p></article>').join('')||'<p>No open tasks.</p>'}${form('logout')}<button class="quiet">Sign out</button></form>`))
      }
      if(req.method!=='POST'||req.headers.origin!==origin||req.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded')return finish(403)
      const chunks=[]
      let length=0
      for await (const chunk of req){length+=chunk.length;if(length>52000)return finish(413);chunks.push(chunk)}
      const form=new URLSearchParams(Buffer.concat(chunks).toString())
      const get=k=>form.get(k)||''
      if(req.url==='/login'||req.url==='/setup'){
        while(attempts.length&&attempts[0]<Date.now()-60000)attempts.shift()
        if(attempts.length>=8)return finish(429,'Try again in a minute.')
        const name=get('name').trim(),pass=get('password')
        if(!name||name.length>48||pass.length<12||pass.length>256)return finish(400,'Choose a profile name and a password of at least 12 characters.')
        if(!profile && local && req.url==='/setup'){
          const salt=token(), next={name,salt,hash:proof(pass,salt).toString('hex')}
          writeFileSync(file,JSON.stringify(next),{flag:'wx',mode:0o600})
          profile=next
        }else if(!profile||req.url!=='/login'||!timingSafeEqual(proof(pass,profile.salt),Buffer.from(profile.hash,'hex'))||name!==profile.name){
          attempts.push(Date.now());return finish(401,html('Sign-in failed. <a href="/">Try again</a>'))
        }
        for(const [key,value] of sessions)if(value.until<Date.now()||sessions.size>=12)sessions.delete(key)
        const fresh=token()
        sessions.set(fresh,{csrf:token(),origin,until:Date.now()+3600000})
        setCookie(fresh,3600)
        return redirect()
      }
      if(!valid||get('csrf')!==session.csrf)return finish(403)
      if(req.url==='/logout'){sessions.delete(id);setCookie('',0);return redirect()}
      if(req.url==='/tasks'){
        const title=get('title').trim(),details=get('details').trim()
        if(!title||title.length>180||details.length>4000)return finish(400)
        insert.run(randomUUID(),title,details,'backlog')
        session.csrf=token()
        return redirect()
      }
      finish(404)
    }catch{finish(500,'Unable to process the request. Check Command Center on your PC.')}
  })
  server.on('close',()=>db.close())
  return server
}

if(import.meta.main){
  const server=companion({
    folder:join(process.env.LOCALAPPDATA,'LEVI','remote'),
    dbPath:join(process.env.APPDATA,'com.local.claude-command-center','command-center.db')
  })
  server.listen(47836,'127.0.0.1',()=>console.log('LEVI Tasks ready at http://127.0.0.1:47836'))
}
