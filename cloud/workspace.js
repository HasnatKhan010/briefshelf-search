import {randomUUID,randomBytes,createHash} from 'node:crypto'
import {validate} from './validators.js'
import {assets,reconcile} from './assets.js'

const hash = text => createHash('sha256').update(text).digest('hex')
const check = (ok,status=400,message='Invalid request.') => {
  if(!ok) throw Object.assign(new Error(message),{status})
}
const uuid = value => typeof value==='string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(value)
const denied = [403,'You no longer have access to this workspace.']
const conflict = [409,'A teammate saved first. Download your edits, then reload to review their changes.']

export async function workspace(db,user,b){
  const {op,space,app}=b
  const query=async(sql,...args)=>(await db.query(sql,args)).rows
  const first=async(...args)=>(await query(...args))[0]
  check(user,401,'Sign in to continue.')
  const uid=user.id
  check(!b.expectedAccount||b.expectedAccount===uid,403,'Account changed. Reload to continue.')
  if(op==='deleteAccount'){
    check(b.expectedAccount===uid,403,'Verify the current account.')
    check(b.confirm==='DELETE')
    await query('delete from accounts where id=$1',uid)
    return {ok:true}
  }
  if(op==='home'||op==='create'){
    await query('select id from accounts where id=$1 for update',uid)
    const rooms=await query(`select s.id,s.name,s.owner from spaces s where owner=$1
      or exists(select 1 from editors where space=s.id and member=$1) order by created`,uid)
    if(!rooms.length||op==='create'){
      check(rooms.filter(r=>r.owner===uid).length<8,400,'Workspace ownership limit reached.')
      const name=op==='create'?b.name:'Personal'
      check(typeof name==='string'&&name.trim()&&name.length<=60)
      rooms.push(await first('insert into spaces(id,name,owner) values ($1,$2,$3) returning id,name,owner',randomUUID(),name.trim(),uid))
    }
    return {spaces:rooms,user:{id:uid,name:user.name,email:user.email,password:user.password}}
  }
  if(op==='join'){
    check(typeof b.token==='string'&&b.token.length===43)
    const token=hash(b.token)
    const room=await first('select s.* from spaces s join links l on s.id=l.space where l.digest=$1 for update of s',token)
    check(room&&room.owner!==uid,400,'Invalid invitation or already the owner.')
    check(await first('delete from links where digest=$1 and expires>now() returning space',token),400,'Invitation expired or used.')
    await query('insert into editors values($1,$2) on conflict do nothing',room.id,uid)
    return {id:room.id}
  }
  check(uuid(space))
  const lock=['read','download','members'].includes(op)?'for share':'for update'
  const room=await first('select * from spaces where id=$1 '+lock,space)
  check(room,...denied)
  const owner=room.owner===uid
  check(owner||await first('select 1 from editors where space=$1 and member=$2',space,uid),...denied)
  if(op==='members'){
    return {people:await query('select id,name from accounts where id=$1 or id in (select member from editors where space=$2)',room.owner,space),
      invite:!!await first('select 1 from links where space=$1 and expires>now()',space)}
  }
  if(op==='leave'&&!owner){
    await query('delete from editors where space=$1 and member=$2',space,uid)
    return {ok:true}
  }
  if(op==='upload'||op==='download')return assets(db,b,user,room)
  if(op==='read'||op==='save'){
    check(['tasks','planner','proofs'].includes(app))
    if(op==='read'){
      const doc=await first(`select version,case when version=$3 then null else snapshot end snapshot,
        modified, a.name author from documents d left join accounts a on d.author=a.id
        where space=$1 and app=$2`,space,app,Number.isInteger(b.version)?b.version:-1)
      return doc||{version:0,snapshot:null}
    }
    const data=JSON.stringify(b.snapshot)
    check(b.snapshot&&typeof b.snapshot==='object'&&!Array.isArray(b.snapshot)&&Buffer.byteLength(data)<=3000000,413,'Snapshot missing or over 3 MB.')
    const prev=await first('select version from documents where space=$1 and app=$2',space,app)
    check(b.version===(prev?.version??0),...conflict)
    try{validate(app,b.snapshot)}catch{check(false,400,'Invalid workspace format. Changes have not been saved.')}
    if(app==='proofs')await reconcile(db,room,b.snapshot)
    await query(`insert into documents(space,app,version,snapshot,author) values($1,$2,$3,$4,$5)
      on conflict(space,app) do update set snapshot=excluded.snapshot,version=excluded.version,author=excluded.author,modified=now()`,
      space,app,b.version+1,data,uid)
    return {version:b.version+1}
  }
  check(owner,403,'Only the owner can do that.')
  if(op==='invite'){
    const token=randomBytes(32).toString('base64url')
    await query(`insert into links(space,digest) values($1,$2)
      on conflict(space) do update set digest=excluded.digest,expires=excluded.expires`,space,hash(token))
    return {token}
  }
  if(op==='revoke')await query('delete from links where space=$1',space)
  else if(op==='remove'){
    check(uuid(b.member))
    await query('delete from editors where space=$1 and member=$2',space,b.member)
    await query('delete from links where space=$1',space)
  }else if(op==='destroy'&&b.confirm==='DELETE')await query('delete from spaces where id=$1',space)
  else check(false)
  return {ok:true}
}
