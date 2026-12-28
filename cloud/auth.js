import {emailAction} from './email.js'
import { promisify } from 'node:util'
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { parse, serialize } from 'cookie'
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse
} from '@simplewebauthn/server'

const SESSION = '__Host-fieldwork'
const FLOW = '__Host-fieldwork-flow'
const random = () => randomBytes(32).toString('base64url')
const hash = value => createHash('sha256').update(value).digest('hex')
const cookie = (name, value, maxAge) => serialize(name, value, {
  httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge
})
const tokenHash = value => /^[A-Za-z0-9_-]{43}$/.test(value) ? hash(value) : null
const ok = () => ({reply: {ok: true}})

function reject(message, status = 400, commitAuth = false) {
  throw Object.assign(new Error(message), {status, commitAuth})
}

// Called only after consuming a challenge and before any account or session writes.
// Commit this rejection to prevent a second attempt with the same challenge.
function failed() {
  reject('Passkey verification failed. Start again.', 400, true)
}

async function throttle(db, req, bucket=null, limit=30) {
  const remote = (process.env.VERCEL === '1' && req.headers['x-vercel-forwarded-for']) ||
    req.socket?.remoteAddress || 'local'
  const {rows} = await db.query(`
    INSERT INTO auth_limits(bucket,hits,expires_at) VALUES ($1,1,now()+interval '1 minute')
    ON CONFLICT(bucket) DO UPDATE SET
      hits = CASE WHEN auth_limits.expires_at <= now() THEN 1 ELSE auth_limits.hits + 1 END,
      expires_at = CASE WHEN auth_limits.expires_at <= now()
        THEN excluded.expires_at ELSE auth_limits.expires_at END
    RETURNING hits`, [hash(bucket||String(remote))])
  if (rows[0].hits > limit) reject('Too many requests. Try again in a minute.', 429)
}

async function options(db, res, body, origin, rpID, oldFlow) {
  const signup = body.op === 'registerOptions'
  const account = signup ? randomUUID() : null
  const name = signup && typeof body.name === 'string' ? body.name.trim() : null
  if (signup && (!name || name.length > 64 || /[\x00-\x1f\x7f]/.test(name)))
    reject('Enter a display name of up to 64 characters.')
  const reply = signup ? await generateRegistrationOptions({
    rpName: 'Fieldwork', rpID, userID: Buffer.from(account),
    userName: name + ' · ' + account.slice(0,8), userDisplayName: name,
    timeout: 120000, attestationType: 'none',
    authenticatorSelection: {residentKey: 'required', userVerification: 'required'}
  }) : await generateAuthenticationOptions({
    rpID, timeout: 120000, userVerification: 'required'
  })
  const token = random()
  await db.query('DELETE FROM auth_flows WHERE token_hash=$1 OR expires_at<=now()', [oldFlow])
  await db.query('DELETE FROM auth_sessions WHERE expires_at<=now()')
  await db.query('DELETE FROM auth_limits WHERE expires_at<=now()')
  await db.query(`INSERT INTO auth_flows(token_hash,origin,action,challenge,account_id,name)
    VALUES($1,$2,$3,$4,$5,$6)`,
    [hash(token), origin, signup ? 'register' : 'login', reply.challenge, account, name])
  res.setHeader('Set-Cookie', cookie(FLOW,token,180))
  return {reply}
}

async function register(db, flow, verify) {
  const result = await verifyRegistrationResponse(verify).catch(failed)
  if (!result.verified) failed()
  const key = result.registrationInfo.credential
  if (key.id !== verify.response.id) failed()
  await db.query('INSERT INTO accounts(id,name) VALUES ($1,$2)', [flow.account_id, flow.name])
  const inserted = await db.query(`INSERT INTO auth_passkeys
    (credential_id,account_id,public_key,last_counter,rp) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT DO NOTHING RETURNING credential_id`,
    [key.id, flow.account_id, Buffer.from(key.publicKey).toString('base64url'),
      key.counter, verify.expectedRPID])
  if (!inserted.rows.length) reject('This passkey is already registered. Sign in instead.', 409)
  return flow.account_id
}

async function login(db, verify) {
  const id = verify.response.id
  const {rows:[key]} = await db.query(`SELECT * FROM auth_passkeys
    WHERE credential_id=$1 AND rp=$2 FOR UPDATE`, [id, verify.expectedRPID])
  if (!key || verify.response.response?.userHandle !== Buffer.from(key.account_id).toString('base64url'))
    failed()
  const result = await verifyAuthenticationResponse({
    ...verify, credential: {id, publicKey: Buffer.from(key.public_key,'base64url'),
      counter: Number(key.last_counter)}
  }).catch(failed)
  if (!result.verified) failed()
  await db.query('UPDATE auth_passkeys SET last_counter=$2 WHERE credential_id=$1',
    [id, result.authenticationInfo.newCounter])
  return key.account_id
}

const derive = promisify(scrypt)
async function newVerifier(password,salt=randomBytes(16)){
  return {salt,verifier:await derive(password,salt,32,{N:32768,r:8,p:3,maxmem:64*1024*1024})}
}
async function checkPassword(row,value){
  if(typeof value!=='string'||value.length>256)return false
  return timingSafeEqual((await newVerifier(value,row.salt)).verifier,row.verifier)
}
async function passwordAccount(db,body,req) {
  const creating=body.op==='passwordRegister'
  const username=typeof body.username==='string'?body.username.trim().toLowerCase():''
  const password=body.password
  const byEmail=!creating&&username.length<=254&&username.includes('@')
  if(!byEmail&&!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(username))
    reject('Use 3–32 letters or digits. Hyphens and underscores are allowed after the first character.',400,true)
  if(typeof password!=='string'||password.length>256||[...password].length<15||!password.trim())
    reject('Choose a password of 15–256 characters.',400,true)
  await throttle(db,req,'password:'+username,10)
  const {rows:[row]}=await db.query(byEmail?
    'SELECT account_id,salt,verifier FROM auth_passwords JOIN verified_emails USING(account_id) WHERE email=$1 FOR UPDATE OF auth_passwords':
    'SELECT account_id,salt,verifier FROM auth_passwords WHERE username=$1 FOR UPDATE',[username])
  const salt=row?.salt||randomBytes(16)
  const {verifier}=await newVerifier(password,salt)
  if(!creating){
    if(!timingSafeEqual(verifier,row?.verifier||Buffer.alloc(32))||!row)
      reject('Username or password did not match.',401,true)
    return row.account_id
  }
  if(row)reject('That username is taken. Try another or sign in.',409,true)
  const account=randomUUID()
  await db.query('INSERT INTO accounts(id,name) VALUES ($1,$2)',[account,username])
  const result=await db.query(`INSERT INTO auth_passwords(username,account_id,salt,verifier)
    VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING account_id`,[username,account,salt,verifier])
  if(!result.rows.length)reject('That username is taken. Try another.',409)
  return account
}

async function issueSession(db,res,session,origin,account){
  const token=random()
  await db.query('DELETE FROM auth_sessions WHERE token_hash=$1',[session])
  await db.query('INSERT INTO auth_sessions(token_hash,account_id,origin) VALUES($1,$2,$3)',
    [hash(token),account,origin])
  res.setHeader('Set-Cookie',[cookie(FLOW,'',0),cookie(SESSION,token,14*86400)])
  return ok()
}

// The caller checks the configured origin before entering this transaction.
export async function auth(db, req, res, body, origin) {
  const rpID = new URL(origin).hostname
  const cookies = parse(req.headers.cookie || '')
  const session = tokenHash(cookies[SESSION])
  const flowToken = tokenHash(cookies[FLOW])
  const {op} = body
  if (['registerOptions','loginOptions','register','login','passwordLogin','passwordRegister'].includes(op))
    await throttle(db, req)
  if(op==='passwordRegister'||op==='passwordLogin'){
    await db.query('DELETE FROM auth_limits WHERE expires_at<=now()')
    await db.query('DELETE FROM auth_sessions WHERE expires_at<=now()')
    const account=await passwordAccount(db,body,req)
    return issueSession(db,res,session,origin,account)
  }
  if (op === 'registerOptions' || op === 'loginOptions')
    return options(db, res, body, origin, rpID, flowToken)
  if (op === 'register' || op === 'login') {
    res.setHeader('Set-Cookie', cookie(FLOW,'',0))
    const {rows:[flow]} = await db.query(`DELETE FROM auth_flows
      WHERE token_hash=$1 AND origin=$2 AND expires_at>now() RETURNING *`, [flowToken, origin])
    const response = body.credential
    if (!flow || flow.action !== op || typeof response?.id !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,1364}$/.test(response.id) || JSON.stringify(response).length > 65536)
      failed()
    const verify = {response, expectedChallenge: flow.challenge,
      expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true}
    const account = op === 'register' ? await register(db,flow,verify) : await login(db,verify)
    return issueSession(db,res,session,origin,account)
  }
  const {rows:[user]} = session ? await db.query(`SELECT a.id,a.name,e.email, p.account_id IS NOT NULL AS password FROM accounts a LEFT JOIN verified_emails e ON e.account_id=a.id LEFT JOIN auth_passwords p ON p.account_id=a.id
    JOIN auth_sessions s ON s.account_id=a.id
    WHERE s.token_hash=$1 AND s.origin=$2 AND s.expires_at>now()`, [session, origin]) : {rows:[]}
  if(['requestReset','resetPassword','requestEmail','verifyEmail'].includes(op)){
    await throttle(db,req,null,15)
    const limit=(key,n,phase)=>throttle(db,req,phase+':'+key,n)
    return emailAction(db,user,body,{limit,checkPassword,newVerifier})
  }
  if (op === 'logout' || op === 'logoutAll') {
    if (user && op === 'logoutAll')
      await db.query('DELETE FROM auth_sessions WHERE account_id=$1', [user.id])
    else if (session)
      await db.query('DELETE FROM auth_sessions WHERE token_hash=$1', [session])
    if (flowToken) await db.query('DELETE FROM auth_flows WHERE token_hash=$1', [flowToken])
    res.setHeader('Set-Cookie', [cookie(FLOW,'',0), cookie(SESSION,'',0)])
    return ok()
  }
  return {user: user || null}
}
