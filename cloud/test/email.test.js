import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {randomBytes} from 'node:crypto'
import {auth} from '../auth.js'
import {schema} from '../migrate.js'
import {deliver} from '../email.js'

test('account-bound verification, reset, expiry, replays and revocation',async t=>{
  const db=new PGlite()
  t.after(()=>db.close())
  await db.exec(await schema())
  let cookie=''
  const call=(op,data={})=>auth(db,{headers:{cookie}},{setHeader(_,v){cookie=v.at(-1).split(';')[0]}},{op,...data},'https://example.org')
  const email='testing@example.org'
  const username='studio'
  const password=randomBytes(28).toString('hex')
  const next=randomBytes(28).toString('hex')
  await call('passwordRegister',{username,password})
  const {user}=await call('home')
  const fields={email,expectedAccount:user.id}
  assert.deepEqual(await call('requestReset',{email}),{reply:{ok:true}})
  const {delivery}=await call('requestEmail',fields)
  const proof={...fields,code:delivery.code,password}
  await assert.rejects(call('verifyEmail',{...proof,expectedAccount:'wrong'}),{status:401})
  await assert.rejects(call('verifyEmail',{...proof,password:'wrong'}),{status:400})
  await assert.rejects(call('resetPassword',proof),{status:400})
  await call('verifyEmail',proof)
  await assert.rejects(call('verifyEmail',proof),{status:400})
  assert.equal((await call('home')).user.email,email)
  const firstCookie=cookie
  await call('passwordLogin',{username:email,password})
  const secondCookie=cookie
  const send=async()=> (await call('requestReset',{email})).delivery.code
  await db.query('delete from auth_limits')
  const old=await send()
  const code=await send()
  const reset={email,password:next,code}
  await assert.rejects(call('resetPassword',{...reset,code:old}),{status:400})
  await assert.rejects(call('requestReset',{email}),{status:429})
  await call('resetPassword',reset)
  await assert.rejects(call('resetPassword',reset),{status:400})
  for(cookie of [firstCookie,secondCookie])assert.equal((await call('home')).user,null)
  await assert.rejects(call('passwordLogin',{username,password}),{status:401})
  await call('passwordLogin',{username:email,password:next})
  assert.equal((await call('home')).user.id,user.id)
  await db.query('delete from auth_limits')
  const expired=await send()
  await db.query("update mail_codes set expires=now()-interval '1 minute'")
  await assert.rejects(call('resetPassword',{...reset,code:expired}),{status:400})
  const last=await send()
  for(let i=0;i<5;i++)await assert.rejects(call('resetPassword',{...reset,code:'bad'}),{status:400})
  await assert.rejects(call('resetPassword',{...reset,code:last}),{status:400})
})
test('mail adapter sends a grouped code to one recipient without exposing session data',async t=>{
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const msg=JSON.parse(opts.body)
    assert.deepEqual(msg.to,['recipient@example.org'])
    assert.match(msg.text,/0123 4567 89AB CDEF/)
    assert.match(msg.subject,/Reset/)
    return Response.json({message_id:'accepted'})
  })
  assert.equal(await deliver({email:'recipient@example.org',purpose:'reset',code:'0123456789ABCDEF'}),'accepted')
})
