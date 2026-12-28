import {readFile} from 'node:fs/promises'
import {connect} from './db.js'
export async function schema(){
  return (await Promise.all(['auth.sql','schema.sql','assets.sql'].map(path=>readFile(new URL(path,import.meta.url),'utf8')))).join('\n')
}
if(process.argv[1]?.endsWith('migrate.js')&&process.env.VERCEL_ENV==='production'){
  const pool=connect()
  try{await pool.query('BEGIN;\n'+await schema()+'\nCOMMIT;')}finally{await pool.end()}
}
