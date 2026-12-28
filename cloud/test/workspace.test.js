import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PGlite} from '@electric-sql/pglite'
import {schema} from '../migrate.js'
import {workspace} from '../workspace.js'
import {auth} from '../auth.js'

test('single-use access, editor restrictions, stale writes, revocation and deletion',async t=>{
  const db=new PGlite()
  t.after(()=>db.close())
  await db.exec(await schema())
  await db.exec(await schema())
  const owner={id:randomUUID(),name:'A'}
  const guest={id:randomUUID(),name:'B'}
  for(const u of [owner,guest])await db.query('insert into accounts(id,name) values($1,$2)',[u.id,u.name])
  const space=(await workspace(db,owner,{op:'home'})).spaces[0].id
  const call=(u,op,fields={})=>workspace(db,u,{space,op,app:'planner',...fields})
  await assert.rejects(call(null,'read'),{status:401})
  await assert.rejects(call(guest,'read'),{status:403})
  const old=await call(owner,'invite')
  const invite=await call(owner,'invite')
  await assert.rejects(call(guest,'join',old),{status:400})
  await call(guest,'join',invite)
  await assert.rejects(call(guest,'join',invite),{status:400})
  for(const action of ['remove','destroy','invite','revoke'])await assert.rejects(call(guest,action),{status:403})
  await assert.rejects(call(guest,'save',{version:0,snapshot:{}}),{status:400})
  const draft={version:0,snapshot:{schema:'tradeoff.v1',rows:[],plans:{},drafts:{},versions:{projects:0,courses:0},next:1}}
  assert.equal((await call(guest,'save',draft)).version,1)
  await assert.rejects(call(owner,'save',draft),{status:409})
  assert.deepEqual((await call(owner,'read')).snapshot,draft.snapshot)
  assert.equal((await call(owner,'read',{version:1})).snapshot,null)
  assert.equal((await call(owner,'read',{app:'tasks'})).version,0)
  await call(owner,'remove',{member:guest.id})
  for(const op of ['save','download','read','members'])await assert.rejects(call(guest,op),{status:403})
  await assert.rejects(call(owner,'deleteAccount',{confirm:'DELETE',expectedAccount:guest.id}),{status:403})
  await call(owner,'deleteAccount',{confirm:'DELETE',expectedAccount:owner.id})
  assert.equal((await db.query('select * from documents')).rows.length,0)
  assert.equal((await db.query('select * from accounts')).rows.length,1)
})
test('expired or missing session grants no access',async()=>{
  const fake={query:async()=>({rows:[]})}
  const session=await auth(fake,{headers:{}},{},{op:'read'},'https://example.org')
  assert.equal(session.user,null)
})
