import {Pool} from 'pg'
export function connect(){
  const url=new URL(process.env.DATABASE_URL)
  url.searchParams.set('sslmode','verify-full')
  return new Pool({connectionString:url.toString(),max:4,connectionTimeoutMillis:10000,idleTimeoutMillis:5000})
}
