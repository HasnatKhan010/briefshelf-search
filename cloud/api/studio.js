import {waitUntil} from '@vercel/functions'
import {deliver} from '../email.js'
import {auth} from '../auth.js'
import {workspace} from '../workspace.js'
import {connect} from '../db.js'
import {clean} from '../assets.js'
let pool
export default async function handler(req,res){
  const origin=process.env.VERCEL ? 'https://fieldwork-studio-hk.vercel.app':'http://localhost:4321'
  res.setHeader('Cache-Control','private, no-store')
  const send=(status,data)=>{
    res.statusCode=status
    res.setHeader('Content-Type','application/json; charset=utf-8')
    res.end(JSON.stringify(data))
  }
  const cron=req.method==='GET'&&process.env.CRON_SECRET&&req.headers.authorization==='Bearer '+process.env.CRON_SECRET
  if(!cron&&(req.method!=='POST'||req.headers.origin!==origin||
    !/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')))return send(403,{error:'Use the Fieldwork app.'})
  let db
  try{
    pool??=connect()
    if(cron){
      await pool.query('DELETE FROM mail_codes WHERE expires<=now()')
      await clean(pool)
      return send(200,{ok:true})
    }
    const b=req.body
    if(typeof b?.op!=='string')return send(400,{error:'Invalid request.'})
    db=await pool.connect()
    await db.query('begin')
    const session=await auth(db,req,res,b,origin)
    const data=session.reply??await workspace(db,session.user,b)
    await db.query('commit')
    if(session.delivery)waitUntil(deliver(session.delivery).catch(()=>console.error('Transactional email delivery failed')))
    send(200,data)
  }catch(e){
    if(db)await db.query(e.commitAuth===true?'commit':'rollback').catch(()=>{})
    if(!Number.isInteger(e.status)||e.status<400||e.status>499){
      console.error('Studio request failed',e.name,e.code)
      return send(500,{error:'Service unavailable. Try again shortly.'})
    }
    send(e.status,{error:e.message})
  }finally{db?.release()}
}
