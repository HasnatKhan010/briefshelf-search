// Only the vocabulary is shared between the sample site and the hosted app.
const seed = fetch('./seed.json').then(response => response.json()).then(db =>
  window.cloud ? {groups: db.groups, stop: db.stop, ...emptyShelf()} : db)

function emptyShelf() {
  return {clients:[{id:1,name:'General'}], records:[]}
}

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

// Stage source changes and generated inbox events together, leaving headroom
// below the 3 MB server limit for later assignments and acknowledgments.
function commitSource(db,workspace,log,mutate,removed) {
  const staged={...db,records:db.records.map(row=>({...row}))}
  const journal={queries:log.queries,events:log.events.slice()}
  const before=nextId
  try {
    trackDemo(staged,workspace,journal,()=>mutate(staged.records),removed)
    if(window.cloud){
      const journals=new Map(logs).set(workspace,journal)
      const bytes=new Blob([JSON.stringify(shelfData(staged,journals))]).size
      if(bytes>2700000)throw Error('This source would exceed the team’s 2.7 MB source and history limit.')
    }
  } catch(error) {
    nextId=before
    throw error
  }
  db.records=staged.records
  log.events=journal.events
}

async function runDemoApi(url, data) {
  const db = await seed
  const {clients, records} = db
  if (url === 'workspaces') {
    if (!data) return clients
    const name = data.name.trim()
    const rename=window.cloud && clients.find(c=>c.id===data.rename)
    if (!name || name.length>64 || clients.some(c => c!==rename && c.name.toLowerCase() === name.toLowerCase()))
      throw Error(window.cloud?'Choose a unique collection name.':'Choose a unique workspace name.')
    if(rename){
      rename.name=name
      return rename
    }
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
    commitSource(db,workspace,log,rows=>{ rows.find(r=>r.revision===row.revision).status=status },row.revision)
    return {status}
  }
  if (id) return history.filter(r => r.doc === Number(id))
  const latest = [...new Map(history.reverse().map(r => [r.doc,r])).values()]
  if (!data) return latest.sort((a,b) => b.effective.localeCompare(a.effective) || a.title.localeCompare(b.title))
  const file = data.get('file')
  if (file && (!/\.(txt|md)$/i.test(file.name) || file.size > 250000))
    throw Error('Choose a .txt or .md file up to 250 KB.')
  const body = file ? new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()) : data.get('body')
  if (records !== db.records) throw Error('The collection changed. Retry this import.')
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
  commitSource(db,workspace,log,rows=>{
    if (old?.status === 'active') rows.find(r=>r.revision===old.revision).status='superseded'
    rows.push({workspace, revision, doc:old?.doc ?? revision, number:(old?.number || 0) + 1,
      title:old?.title ?? title, topic:old?.topic ?? topic, effective, body, status:'active'})
  })
  return {revision}
}
window.demoApi = async (url,data) => {
  const result = await runDemoApi(url,data)
  if (data) window.cloud?.changed()
  return result
}

// A teammate can submit arbitrary JSON. Reject a malformed snapshot before
// updating any app state and retain only known fields for the search index.
function validateShelf(snapshot) {
  function require(ok) {
    if (!ok) throw Error('Invalid BriefShelf workspace. No changes applied.')
  }
  const positive = n => Number.isSafeInteger(n) && n > 0 && n < 2 ** 31
  const string = (s,max) => typeof s==='string' && s.length <= max
  const dateString = s => string(s,10) && /^\d{4}-\d{2}-\d{2}$/.test(s)
  require(snapshot?.schema==='briefshelf.v1' && Array.isArray(snapshot.clients) &&
    snapshot.clients.length && Array.isArray(snapshot.records) &&
    Array.isArray(snapshot.logs) && Array.isArray(snapshot.tasks))
  const clients = snapshot.clients.map(({id,name},i)=>{
    require(id===i+1 && string(name,64) && name.trim())
    return {id,name}
  })
  const heads = new Map()
  const records = snapshot.records.map((row,i)=>{
    const {workspace,revision,doc,number,title,topic,effective,body,status}=row
    require(positive(workspace) && workspace<=clients.length && revision===i+1 &&
      positive(doc) && positive(number) && string(title,120) && title.trim() &&
      string(topic,64) && dateString(effective) && string(body,250000) && body.trim() &&
      ['active','withdrawn','superseded'].includes(status))
    const prev=heads.get(doc)
    require(prev ? prev.workspace===workspace && prev.status!=='active' && prev.title===title &&
      prev.topic===topic && prev.number+1===number && prev.effective<=effective :
      doc===revision && number===1)
    heads.set(doc,row)
    return {workspace,revision,doc,number,title,topic,effective,body,status}
  })
  const ids = new Set()
  let next = 1
  function question({id,query,mode}) {
    require(positive(id) && !ids.has(id) && string(query,500) &&
      ['keyword','semantic','hybrid'].includes(mode))
    ids.add(id)
    next=Math.max(next,id+1)
    return {id,query,mode}
  }
  const journals = new Map()
  for (const {workspace,queries,events} of snapshot.logs) {
    require(positive(workspace) && workspace<=clients.length && !journals.has(workspace) &&
      Array.isArray(queries) && Array.isArray(events))
    function excerpt({doc,revision,text}) {
      const record=records[revision-1]
      require(positive(revision) && record?.workspace===workspace && record.doc===doc &&
        string(text,1800) && record.body.includes(text))
      return {doc,revision,title:record.title,text}
    }
    function quote(value) {
      if (value===null) return null
      const {doc,revision,title,text}=excerpt(value)
      require(Array.isArray(value.conflicts))
      return {doc,revision,title,number:records[revision-1].number,text,conflicts:value.conflicts.map(excerpt)}
    }
    journals.set(workspace,{queries:queries.map(question),events:events.map(event=>{
      const {previous,latest,kind,acknowledged,created}=event
      require(['New match','Source changed','Source removed'].includes(kind) &&
        typeof acknowledged==='boolean' && string(created,19))
      return {...question(event),previous:quote(previous),latest:quote(latest),kind,acknowledged,created}
    })})
  }
  const tasks=new Map()
  for (const {key,picked,done,owner,due,action} of snapshot.tasks) {
    require(string(key,48) && /^\d+\/\d+\/\d+$/.test(key) && !tasks.has(key))
    const [workspace,revision]=key.split('/').map(Number)
    require(records[revision-1]?.workspace===workspace && typeof picked==='boolean' &&
      typeof done==='boolean' && string(owner,80) && (due==='' || dateString(due)) &&
      string(action,300))
    tasks.set(key,{picked,done,owner,due,action})
  }
  return {clients,records,journals,tasks,next}
}

function shelfData({clients,records},sourceLogs) {
  const journals=Array.from(sourceLogs,([workspace,log])=>({workspace,...log}))
    .filter(log=>log.queries.length || log.events.length)
  const tasks=Array.from(taskNotes,([key,n])=>({key,...n}))
    .filter(n=>n.picked || n.done || n.owner || n.due || n.action)
  return {schema:'briefshelf.v1',clients,records,logs:journals,tasks}
}

async function readShelf() {
  return structuredClone(shelfData(await seed,logs))
}

async function writeShelf(snapshot) {
  const db=await seed
  const validated=validateShelf(snapshot===null ?
    {schema:'briefshelf.v1',...emptyShelf(),logs:[],tasks:[]} : snapshot)
  db.clients=validated.clients
  db.records=validated.records
  logs.clear()
  validated.journals.forEach((v,k)=>logs.set(k,v))
  nextId=validated.next
  taskNotes.clear()
  validated.tasks.forEach((v,k)=>taskNotes.set(k,v))
}
