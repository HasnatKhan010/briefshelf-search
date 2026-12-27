// Pages adapter. All edits live in this tab's memory until reload.
const seed = fetch('./seed.json').then(response => response.json())

function splitPassages(record) {
  const rows = []
  const chars = Array.from(record.body)
  let start = 0
  for (const block of record.body.split(/(\r?\n[ \t]*\r?\n)/)) {
    const end = start + Array.from(block).length
    while (start < end && /\s/.test(chars[start])) start++
    while (start < end) {
      let stop = Math.min(start + 900, end)
      if (stop < end) {
        const offset = chars.slice(start + 450, stop).lastIndexOf(' ')
        if (offset >= 0) stop = start + 451 + offset
      }
      rows.push({...record, start, end:stop, text:chars.slice(start, stop).join('')})
      start = stop
    }
  }
  return rows
}

function rankDemo(active, query, mode, {groups, stop}) {
  const words = text => [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu))]
    .filter(term => term.length > 1 && !stop.includes(term))
  const concepts = new Map()
  groups.forEach((group, i) => group.split(' ').forEach(term => concepts.set(term, i)))
  function vector(terms) {
    const weights = new Map()
    for (const term of terms) {
      const key = concepts.get(term) ?? term
      const weight = term === 'where' ? 0.6 : concepts.has(term) ? 2 : 0.65
      weights.set(key, Math.max(weights.get(key) || 0, weight))
    }
    const norm = Math.sqrt([...weights.values()].reduce((sum, x) => sum + x*x, 0)) || 1
    weights.forEach((value, key) => weights.set(key, value / norm))
    return weights
  }
  const terms = words(query)
  const meaningful = terms.filter(t => concepts.get(t) !== groups.length - 1)
  if (!meaningful.length) return []
  const q = vector(terms)
  const first = active.map(r => splitPassages(r))
  const rows = first.flat().map(row => ({...row, ranks:{}, score:0, terms:new Set(words(row.text))}))
  const idf = new Map(terms.map(t => [t, Math.log((rows.length + 1) /
    (0.5 + rows.filter(r => r.terms.has(t)).length))]))
  for (const row of rows) {
    row.keyword = terms.reduce((s,t) => s + (row.terms.has(t) ? idf.get(t) : 0), 0)
    const v = vector(row.terms)
    row.semantic = [...q].reduce((s,[key,w]) => s + w * (v.get(key) || 0), 0)
  }
  for (const arm of mode === 'hybrid' ? ['keyword','semantic'] : [mode]) {
    rows.filter(r => arm === 'keyword' ? r.keyword > 0 : r.semantic >= 0.32)
      .sort((a,b) => b[arm] - a[arm]).forEach((r,i) => {
        r.ranks[arm] = i + 1
        r.score += 1 / (61 + i)
      })
  }
  const required = Math.ceil(0.6 * meaningful.length)
  return rows.filter(r => r.score && (r.ranks.semantic ||
      meaningful.filter(t => r.terms.has(t)).length >= required))
    .sort((a,b) => b.score - a.score || b.effective.localeCompare(a.effective))
    .slice(0,10).map(row => {
      const anchor = first.find(([p]) => p.doc === row.doc)[0]
      row.conflicts = first.map(([p]) => p).filter(p => row.topic && p.topic === row.topic &&
        p.doc !== row.doc && p.text.trim() !== anchor.text.trim())
      return row
    })
}

const logs = new Map()
let nextId = 1

function trackDemo(db, workspace, log, mutate, removed) {
  function top(q) {
    const active = db.records.filter(r=>r.workspace===workspace && r.status==='active').reverse()
    const hit = rankDemo(active,q.query,q.mode,db)[0]
    if (!hit) return null
    const {doc,revision,title,number,text,conflicts} = hit
    return {doc,revision,title,number,text,conflicts:conflicts.map(({doc,revision,title,text})=>({doc,revision,title,text}))}
  }
  const before = log.queries.map(top)
  mutate()
  log.queries.forEach((q,i)=>{
    const previous = before[i], latest = top(q)
    if (JSON.stringify(previous)===JSON.stringify(latest)) return
    const kind = !latest || (previous && previous.revision===removed) ? 'Source removed' :
      previous ? 'Source changed' : 'New match'
    log.events.unshift({...q,id:nextId++,previous,latest,kind,acknowledged:false,
      created:new Date().toISOString().slice(0,19).replace('T',' ')})
  })
}

async function demoApi(url, data) {
  const db = await seed
  const {clients, records} = db
  if (url === 'workspaces') {
    if (!data) return clients
    const name = data.name.trim()
    if (!name || clients.some(c => c.name.toLowerCase() === name.toLowerCase()))
      throw Error('Choose a unique workspace name.')
    const client = {id:clients.length + 1, name}
    clients.push(client)
    return client
  }
  const {pathname, searchParams} = new URL('/' + url, location.origin)
  const [scope, resource, id, status] = pathname.slice(1).split('/')
  const workspace = Number(scope)
  if (!logs.has(workspace)) logs.set(workspace,{queries:[],events:[]})
  const log = logs.get(workspace)
  if (resource==='changes') {
    if (id==='ack') log.events.find(e=>e.id===Number(status)).acknowledged=true
    else if (id==='remove') log.queries=log.queries.filter(q=>q.id!==Number(status))
    else if (data && !log.queries.some(q=>q.query===data.query && q.mode===data.mode))
      log.queries.push({...data,id:nextId++})
    return log
  }
  const history = records.filter(r => r.workspace === workspace).reverse()
  if (resource === 'search')
    return rankDemo(history.filter(r => r.status === 'active'), searchParams.get('q'), searchParams.get('mode'), db)
  if (resource === 'revisions') {
    const row = history.find(r => r.revision === Number(id) && r.status === 'active')
    if (!row) throw Error('No active revision found.')
    trackDemo(db,workspace,log,()=>{ row.status = status },row.revision)
    return {status}
  }
  if (id) return history.filter(r => r.doc === Number(id))
  const latest = [...new Map(history.reverse().map(r => [r.doc,r])).values()]
  if (!data) return latest.sort((a,b) => b.effective.localeCompare(a.effective) || a.title.localeCompare(b.title))
  const file = data.get('file')
  if (file && (!/\.(txt|md)$/i.test(file.name) || file.size > 250000))
    throw Error('Choose a .txt or .md file up to 250 KB.')
  const body = file ? new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()) : data.get('body')
  const title = data.get('title').trim()
  const effective = data.get('effective')
  const topic = data.get('topic').trim().toLowerCase()
  const old = latest.find(r => r.title.toLowerCase() === title.toLowerCase())
  if (!title || !body.trim() || body.includes('\0') || new Blob([body]).size > 250000)
    throw Error('Add a title and up to 250 KB of text.')
  if (effective > today() || (old && effective < old.effective)) throw Error('Check the effective date.')
  if (old && !data.has('replace')) throw Error('Confirm replacement of the existing title.')
  if (old && topic && topic !== old.topic) throw Error('Keep the original fact key.')
  const revision = records.length + 1
  trackDemo(db,workspace,log,()=>{
    if (old?.status === 'active') old.status = 'superseded'
    records.push({workspace, revision, doc:old?.doc ?? revision, number:(old?.number || 0) + 1,
      title, topic:old?.topic ?? topic, effective, body, status:'active'})
  })
  return {revision}
}
window.demoApi = demoApi
