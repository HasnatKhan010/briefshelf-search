import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {PGlite} from '@electric-sql/pglite'
import {auth} from '../auth.js'
import {schema} from '../migrate.js'

test('password signup issues a session independent of existing passkey display names',async t=>{
  const db=new PGlite()
  t.after(()=>db.close())
  await db.exec(await schema())
  const original=randomUUID()
  await db.query('insert into accounts(id,name) values($1,$2)',[original,'studio'])
  let cookie=''
  const response={setHeader(_,list){cookie=list.at(-1).split(';')[0]}}
  const call=(op,fields={})=>auth(db,{headers:{cookie}},response,{op,...fields},'https://example.org')
  const signup={username:'Studio',password:randomBytes(24).toString('base64url')}
  await assert.rejects(call('passwordRegister',{...signup,password:'short'}),{status:400})
  await call('passwordRegister',signup)
  const {user}=await call('home')
  assert.notEqual(user.id,original)
  await call('logout')
  assert.equal((await call('home')).user,null)
  await assert.rejects(call('passwordRegister',{...signup,username:'studio'}),{status:409})
  await assert.rejects(call('passwordLogin',{...signup,password:signup.password+'x'}),{status:401})
  await call('passwordLogin',{...signup,username:'studio'})
  assert.equal((await call('home')).user.id,user.id)
  await db.query('delete from accounts where id=$1',[user.id])
  assert.equal((await db.query('select * from auth_passwords')).rows.length,0)
  assert.equal((await call('home')).user,null)
})
