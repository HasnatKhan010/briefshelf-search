let ws=1, clients=[], view='search', query='When is the revised handoff?', mode='hybrid'
let results=[], selected=0, versions=[], current, renderId=0, previewId=0
const tabs = [['search','Search'],['library','Documents'],['changes','Changes']]
async function start() {
  clients = await api('workspaces')
  await navigate(view)
}
function picker(){
  return `<div class="row picker">${icon('folder',19)}<select aria-label="Workspace" onchange="changeClient(this.value)">${options(clients,ws)}<option value="new">＋ New workspace</option></select></div>`
}
async function changeClient(value){
  if(value === 'new') {
    $('.picker select').value = String(ws)
    modal('Create a workspace','<label>Client name<input name="name" required maxlength="64" placeholder="Studio name"></label>', 'Create workspace', async form=>{
      ws = (await api('workspaces',{name:form.get('name')})).id
      await start()
    })
  } else { ws = +value; await navigate(view) }
}
async function navigate(page) {
  view=page
  $('#toast').hidden=true
  const id=++renderId
  $('#main').textContent='Loading…'
  const state=await api(ws+'/changes')
  if (id!==renderId) return
  inbox=state
  const count=inbox.events.filter(e=>!e.acknowledged).length
  tabs[2][1]=count?'Changes ('+count+')':'Changes'
  header(tabs,view,btn('Add source','addSource()','dark','plus'))
  const searching = page==='search'
  const changes = page==='changes'
  $('#main').innerHTML = `<div class="intro"><div><h1>${changes?'Decision changes':searching?'Search the brief':'Documents'}</h1>
      <p class="sub">${changes?'Review changes to the top passage for each saved query.':searching?'Find the current answer in your client’s notes and revisions.':'Inspect revisions and manage the sources available to search.'}</p></div>${picker()}</div>
    ${searching ? `<form class="line box query" id="query">${icon('search',23)}
        <input aria-label="Search terms" required maxlength="500" value="${esc(query)}" placeholder="Search project notes…">
        <button class="primary">Search</button></form>
      <div class="row spread modes"><div class="row segmented">${['hybrid','keyword','semantic'].map(m=>btn(m,`setMode('${m}')`,mode===m?'chosen':'')).join('')}</div>
        ${btn('Save query','saveQuery()','small','plus')}</div>` : ''}
    <div id="body">Loading…</div>`
  if (changes) return renderChanges()
  if (searching) {
    $('#query').onsubmit = e=>{e.preventDefault(); setMode(mode)}
    const data=await api(`${ws}/search?mode=${mode}&q=${encodeURIComponent(query)}`)
    if (id!==renderId) return
    results=data
  } else {
    const data=await api(`${ws}/documents`)
    if (id!==renderId) return
    results=data
  }
  if (!results.length) {
    $('#body').innerHTML=`<div class="box empty"><h2>${searching?'No reliable match':'No documents yet'}</h2><p>${searching?'Try another phrase or check the active documents in this workspace.':'Add your first plain text or Markdown source.'}</p><div class="row center">${searching?btn('View documents',"navigate('library')",'','folder'):btn('Add source','addSource()','primary','plus')}</div></div>`
    return
  }
  $('#body').innerHTML=`<div class="split"><div><div class="row spread count"><h2>${results.length} ${searching ? (results.length===1?'passage':'passages'):(results.length===1?'document':'documents')}</h2><small>${searching?'Ranked by relevance':'Latest revision'}</small></div><div id="hits"></div></div><aside class="box" id="source"></aside></div>`
  await selectHit(0, results[0].doc, false)
}
function setMode(value) {
  query=$('#query input').value.trim()
  mode=value
  navigate('search')
}
function listHits(){
  $('#hits').innerHTML=results.map((r,i)=>`<button class="hit box ${i===selected?'selected':''}" onclick="selectHit(${i})">
    <div class="row spread"><h3 class="line">${icon('file',18)} ${esc(r.title)}</h3><span class="tag ${r.status==='active'?'':'gray'}">v${r.number} · ${r.status}</span></div>
    ${r.text?`<p>${esc(r.text)}</p>`:''}
    <div class="row spread"><small>${date(r.effective)}</small>${r.conflicts?.length?'<span class="tag warn">Review conflict</span>':`<small>${Object.entries(r.ranks||{}).map(([k,v])=>k+' #'+v).join(' · ')}</small>`}</div></button>`).join('')
}
async function selectHit(i,doc=results[i].doc,scroll=true) {
  const id=renderId
  const request=++previewId
  selected=i
  listHits()
  $('#source').textContent='Opening source…'
  const data=await api(`${ws}/documents/${doc}`)
  if (id!==renderId || request!==previewId) return
  versions=data
  showRevision(0)
  if (scroll && window.innerWidth<=760) $('#source').scrollIntoView()
}
function showRevision(index) {
  const r=current=versions[index], hit=results[selected]
  const exact=r.revision===hit.revision && r.status==='active' && !!hit.text
  // Python offsets count Unicode code points, JS string slices count UTF-16 units.
  const chars=exact ? Array.from(r.body) : []
  const text=exact?esc(chars.slice(0,hit.start).join(''))+'<mark>'+esc(hit.text)+'</mark>'+esc(chars.slice(hit.end).join('')):esc(r.body)
  const conflict=exact && hit.conflicts.length
  $('#source').innerHTML=`<div class="row spread eyebrow"><span class="kicker row">${icon('book',16)} Source preview</span><span class="tag ${r.status==='active'?'':'gray'}">${r.status}</span></div>
    <article><h2>${esc(r.title)}</h2><p class="meta">Revision ${r.number} &nbsp;·&nbsp; Effective ${date(r.effective)}</p>
    <div class="prose">${text}</div>
    ${conflict?`<div class="notice warn"><b>Conflicting records</b><p>Check both sources and retire the outdated revision before exporting.</p>${hit.conflicts.map(x=>`<p class="top">${esc(x.text)}</p>${btn(esc(x.title),`selectHit(${selected},${x.doc})`,'small top','file')}`).join('')}</div>`:''}
    <div class="row top">${exact&&!conflict?btn('Export passage','exportHit()','small','download'):''}
    ${r.status==='active'?btn('New revision','addSource(true)','small','plus')+btn('Retire','retire()','small ghost','minus'):''}</div></article>
    <section class="versions"><div class="row spread"><div class="kicker row">${icon('clock',15)} Revision history</div>
    ${versions.length>1?btn('Compare','compareVersions()','small','swap'):''}</div>
    ${versions.map((v,i)=>btn(`<b>v${v.number}</b> ${date(v.effective)}<span>${v.status}</span>`,`showRevision(${i})`,'wide ghost rev '+(i===index?'active':''))).join('')}</section>`
}
function exportHit(){
  const row=results[selected]
  save('evidence.json',{schema:'fieldwork.evidence.v1',workspace:clients.find(c=>c.id===ws).name,
       source:row.title,revision:row.number,effective:row.effective,passage:row.text})
}
function retire(){
  const r=current
  modal('Retire this revision?',`<p>${esc(r.title)} · v${r.number}</p><p>Search will exclude it immediately. Earlier revisions will stay inactive.</p><select aria-label="Status" name="status"><option value="withdrawn">Withdraw</option><option value="superseded">Mark superseded</option></select>`,'Confirm',async form=>{
    await api(`${ws}/revisions/${r.revision}/${form.get('status')}`,{})
    await navigate(view)
  })
}
function addSource(revise=false){
  const r=revise?current:{}
  modal(revise?'New revision':'Add a source',`<label>Document title<input name="title" required maxlength="120" value="${esc(r.title)}" ${revise?'readonly':''}></label>
  <div class="grid"><label>Effective date<input type="date" name="effective" required max="${today()}" value="${today()}"></label>
  <label>Fact key · optional<input name="topic" maxlength="48" value="${esc(r.topic)}" placeholder="deadline" ${revise?'readonly':''}></label></div>
  <small>Use the same key on separate sources to flag differences in their first paragraphs.</small>
  <label>Paste text or Markdown<textarea rows="4" name="body">${esc(r.body)}</textarea></label>
  <label>Or use a .txt or .md file instead<input type="file" name="file" accept=".md,.txt"></label>
  <label class="row"><input type="checkbox" name="replace" value="true" ${revise?'required':''}>Replace an active version with the same title</label>`,'Save source',async form=>{
    if (!form.get('file').name) form.delete('file')
    await api(`${ws}/documents`,form)
    await navigate('library')
  })
}
start()
