import {createHash,randomBytes,timingSafeEqual} from 'node:crypto'

const digest=s=>createHash('sha256').update(s).digest('hex')
const invalid='Invalid or expired code. Request a new code and try again.'
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status,commitAuth:true})}
export const sender='fieldwork-studio-hk@agentmail.to'

export async function deliver({email,code,purpose}){
  const title=purpose==='reset'?'Reset your Fieldwork password':purpose==='test'?'Fieldwork delivery test':'Verify your Fieldwork email'
  const message=purpose==='test'?'This test code is for checking delivery only. It cannot change any account.':
    'Enter this code in Fieldwork Studio within 15 minutes. Only the latest code works. Never share it. If you did not make this request, ignore this email.'
  const r=await fetch('https://api.agentmail.to/v0/inboxes/'+sender+'/messages/send',{
    method:'POST',headers:{Authorization:'Bearer '+process.env.AGENTMAIL_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({to:[email],subject:title,text:title+'\n\n'+code.match(/.{4}/g).join(' ')+'\n\n'+message+'\n\nFieldwork Studio · fieldwork-studio-hk.vercel.app'}),
    signal:AbortSignal.timeout(12000)
  })
  if(!r.ok)throw Error('Delivery status '+r.status)
  return (await r.json()).message_id
}

export async function emailAction(db,user,b,{limit,checkPassword,newVerifier}){
  const reset=b.op==='requestReset'||b.op==='resetPassword'
  if(!reset&&(!user||user.id!==b.expectedAccount))fail('Sign in again to verify your address.',401)
  const email=typeof b.email==='string'?b.email.trim().toLowerCase():''
  if(email.length>254||!/^[a-z0-9_+.-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email))fail('Enter a valid email address.')
  const purpose=reset?'reset':'verify'
  const sending=b.op==='requestReset'||b.op==='requestEmail'
  await limit('mail:'+purpose+':'+email,sending?2:8,sending?'send':'check')
  const {rows:[account]}=await db.query(reset?
    'SELECT e.account_id FROM verified_emails e JOIN auth_passwords p USING(account_id) WHERE e.email=$1':
    'SELECT id AS account_id FROM accounts WHERE id=$1',[reset?email:user.id])
  const result={reply:{ok:true}}
  if(!account){
    if(sending)return result
    fail(invalid)
  }
  const id=account.account_id
  if(sending){
    if(!reset){
      await limit('verify:'+id,3,'send')
      if((await db.query('SELECT 1 FROM verified_emails WHERE account_id=$1',[id])).rows.length)
        fail('An address is already verified.')
    }
    const code=randomBytes(8).toString('hex').toUpperCase()
    await db.query(`INSERT INTO mail_codes(account_id,purpose,email,digest) VALUES ($1,$2,$3,$4)
      ON CONFLICT (account_id,purpose) DO UPDATE SET email=excluded.email,digest=excluded.digest,
      expires=excluded.expires,attempts=0`,[id,purpose,email,digest(code)])
    return {...result,delivery:{email,code,purpose}}
  }
  if(reset&&(typeof b.password!=='string'||b.password.length>256||[...b.password].length<15||!b.password.trim()))
    fail('Choose a password of 15–256 characters.')
  const code=typeof b.code==='string'?b.code.replace(/\s/g,'').toUpperCase():''
  const {rows:[challenge]}=await db.query(`UPDATE mail_codes SET attempts=attempts+1
    WHERE account_id=$1 AND purpose=$2 AND email=$3 AND expires>now() AND attempts<5 RETURNING digest`,[id,purpose,email])
  if(!challenge||!timingSafeEqual(Buffer.from(challenge.digest),Buffer.from(digest(code))))fail(invalid)
  if(reset){
    const {salt,verifier}=await newVerifier(b.password)
    await db.query('UPDATE auth_passwords SET salt=$2,verifier=$3 WHERE account_id=$1',[id,salt,verifier])
    await db.query('DELETE FROM auth_sessions WHERE account_id=$1',[id])
  }else{
    const {rows:[password]}=await db.query('SELECT salt,verifier FROM auth_passwords WHERE account_id=$1 FOR UPDATE',[id])
    if(password&&!await checkPassword(password,b.password))fail('Check your current password and code.')
    const bound=await db.query('INSERT INTO verified_emails(account_id,email) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING account_id',[id,email])
    if(!bound.rows.length)fail('This address or account is already linked.')
  }
  await db.query('DELETE FROM mail_codes WHERE account_id=$1 AND purpose=$2',[id,purpose])
  return result
}
