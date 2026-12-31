import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync, readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {companion} from './server.mjs'
import {once} from 'node:events'
test('owner setup, login, task writes, CSRF, replay, logout and profile persistence',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'levi-test-')),dbPath=join(folder,'test.db')
  const db=new DatabaseSync(dbPath)
  db.exec(readFileSync(new URL('../src-tauri/migrations/001_initial.sql',import.meta.url),'utf8'))
  const s=companion({folder,dbPath})
  s.listen(0,'127.0.0.1')
  await once(s,'listening')
  t.after(()=>{s.close();db.close()})
  const origin='http://127.0.0.1:'+s.address().port
  let cookie=''
  const post=(path,data,from=origin)=>fetch(origin+path,{method:'POST',headers:{origin:from,cookie},body:new URLSearchParams(data),redirect:'manual'})
  const page=async()=> (await fetch(origin,{headers:{cookie}})).text()
  const creds={name:'Tester',password:crypto.randomUUID()}
  assert.match(await page(),/Create owner/)
  assert.equal((await fetch(origin)).headers.get('referrer-policy'),'same-origin')
  assert.equal((await post('/setup',creds,'null')).status,403)
  assert.equal((await post('/tasks',{title:'bad'})).status,403)
  assert.equal((await post('/setup',creds,'https://other.invalid')).status,403)
  const res=await post('/setup',creds)
  assert.equal(res.status,303)
  cookie=res.headers.get('set-cookie').split(';')[0]
  const csrf=async()=> (await page()).match(/name="csrf" value="([^"]+)"/)[1]
  const data={csrf:await csrf(),title:'<Task>',details:'Check'}
  assert.equal((await post('/tasks',data)).status,303)
  assert.equal((await post('/tasks',data)).status,403)
  assert.match(await page(),/&lt;Task&gt;/)
  assert.equal(db.prepare('select status from tasks').get().status,'backlog')
  assert.equal((await post('/logout',{csrf:await csrf()})).status,303)
  assert.match(await page(),/Sign in/)
  assert.equal((await post('/login',{...creds,password:crypto.randomUUID()})).status,401)
  assert.equal((await post('/login',creds)).status,303)
  assert.ok(!readFileSync(join(folder,'owner.json'),'utf8').includes(creds.password))
})
