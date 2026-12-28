let ws=1, clients=[], view=location.hash==='#tasks'?'tasks':'search', query='When is the revised handoff?', mode='hybrid'
let results=[], selected=0, versions=[], current, renderId=0, previewId=0
const tabs = [['search','Search'],['library','Documents'],['changes','Changes'],['tasks','Tasks']]
async function start() {
  clients = await api('workspaces')
  if(!clients.some(c=>c.id===ws)) ws=clients[0].id
  await navigate(view)
}
function picker(){
  const noun=window.cloud?'Collection':'Workspace'
  return `<div class="row picker">${icon('folder',19)}<select aria-label="${noun}" onchange="changeClient(this.value)">${options(clients,ws)}<option value="new">＋ New ${noun.toLowerCase()}</option>${window.cloud?'<option value="rename">Rename collection…</option>':''}</select></div>`
}
async function changeClient(value){
  if(window.cloud && (value==='new'||value==='rename')){
    $('.picker select').value=String(ws)
    const rename=value==='rename', current=clients.find(c=>c.id===ws)
    const title=rename?'Rename collection':'Create collection'
    modal(title,`<label>Collection name<input name="name" required maxlength="64" value="${rename?esc(current.name):''}"></label><small>Everyone in this team workspace can access all its collections.</small>`,title,async form=>{
      ws=(await api('workspaces',{name:form.get('name'),rename:rename?current.id:null})).id
      await start()
    })
    return
  }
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
  if(page==='tasks')return taskDesk(id)
  const searching = page==='search'
  const changes = page==='changes'
  $('#main').innerHTML = `<div class="intro"><div><h1>${changes?'Decision <em>changes</em>':searching?'Search your <em>briefs</em>':'Document <em>library</em>'}</h1>
      <p class="sub">${changes?'Review updates to your saved queries.':searching?'Find the latest decisions across your client’s notes and revisions.':window.cloud?'Everyone in this team workspace can access all its collections.':'Browse sources and inspect their revision history.'}</p></div><div class="engraving" aria-hidden="true"></div></div>
    ${searching ? `<form class="line box query" id="query">${icon('search',23)}
        <input aria-label="Search terms" required maxlength="500" value="${esc(query)}" placeholder="Search project notes…">
        <kbd>/</kbd><button class="primary">Search ${icon('next',18)}</button></form>
      <div class="row spread modes"><div class="row segmented">${['hybrid','keyword','semantic'].map(m=>btn(m,`setMode('${m}')`,mode===m?'chosen':'',m)).join('')}</div>
        ${btn('Save query','saveQuery()','small ghost save','bookmark')}</div>` : ''}
    <div id="body">Loading…</div>`
  if (changes) return renderChanges()
  if (searching) {
    for(const button of document.querySelectorAll('.segmented button'))
      button.setAttribute('aria-pressed',button.classList.contains('chosen'))
    $('#query input').setAttribute('aria-keyshortcuts','/')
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
  $('#body').innerHTML=`<div class="split results ${searching?'':'library'}"><div class="index">
    <div class="row spread count"><h2>${searching?'Results':'Documents'} <span>${results.length}</span></h2>
    <small>${searching?'By relevance':'Latest revision'}</small></div>
    <div id="hits"></div></div><aside class="box" id="source"></aside>
    <section class="versions"></section></div>`
  await selectHit(0, results[0].doc, false)
}
function setMode(value) {
  query=$('#query input').value.trim()
  mode=value
  navigate('search')
}
function listHits(){
  $('#hits').innerHTML=results.map((r,i)=>`<button class="hit box ${i===selected?'selected':''}" aria-pressed="${i===selected}" onclick="selectHit(${i})">
    <div class="row spread"><h3 class="line">${icon('file',18)} ${esc(r.title)}</h3><span class="tag ${r.status==='active'?'':'gray'}"><i></i>${r.status}</span></div>
    ${r.text?`<p>${esc(r.text)}</p>`:''}
    <div class="row spread"><small>v${r.number} &nbsp;·&nbsp; ${date(r.effective)}</small>${r.conflicts?.length?'<span class="tag warn">Review conflict</span>':`<small>${Object.entries(r.ranks||{}).map(([k,v])=>k+' #'+v).join(' · ')}</small>`}</div></button>`).join('')
}
async function selectHit(i,doc=results[i].doc,scroll=true) {
  const id=renderId
  const request=++previewId
  selected=i
  if (!$('#hits').children.length) listHits()
  else document.querySelectorAll('.hit').forEach((button,index)=>{
    button.classList.toggle('selected',index===selected)
    button.setAttribute('aria-pressed',index===selected)
  })
  $('.versions').innerHTML=''
  $('#source').textContent='Opening source…'
  const data=await api(`${ws}/documents/${doc}`)
  if (id!==renderId || request!==previewId) return
  versions=data
  showRevision(0,scroll)
}
function showRevision(index,scroll=true) {
  const r=current=versions[index], hit=results[selected]
  const exact=r.revision===hit.revision && r.status==='active' && !!hit.text
  // Python offsets count Unicode code points, JS string slices count UTF-16 units.
  const chars=exact ? Array.from(r.body) : []
  const text=exact?esc(chars.slice(0,hit.start).join(''))+'<mark>'+esc(hit.text)+'</mark>'+esc(chars.slice(hit.end).join('')):esc(r.body)
  const conflict=exact && hit.conflicts.length
  $('#source').innerHTML=`<div class="row spread eyebrow"><span class="kicker row">${icon('book',18)} Source preview</span>
    <div class="row tools">
      ${conflict?'':`<button aria-label="Copy ${exact?'passage':'source'}" title="Copy ${exact?'passage':'source'}" class="square ghost" onclick="copySource()">${icon('copy',18)}</button>`}
      <button aria-label="Reading view" title="Reading view" class="square ghost" onclick="readSource()">${icon('expand',18)}</button>
    </div></div>
    <article><h2>${esc(r.title)}</h2><p class="meta">Revision ${r.number} &nbsp;·&nbsp; Effective ${date(r.effective)}${r.status!=='active'?' · '+r.status:''}</p>
    <div class="prose">${text}</div>
    ${conflict?`<div class="notice warn"><b>Conflicting records</b><p>Check both sources and retire the outdated revision before exporting.</p>${hit.conflicts.map(x=>`<p class="top">${esc(x.text)}</p>${btn(esc(x.title),`selectHit(${selected},${x.doc})`,'small top','file')}`).join('')}</div>`:''}
    <div class="row top actions">${exact&&!conflict?btn('Export passage','exportHit()','small primary','download'):''}
    ${r.status==='active'?btn('New revision','addSource(true)','small','plus')+btn('Retire','retire()','small ghost','minus'):''}</div></article>`
  $('.versions').innerHTML=`<div class="row spread"><div class="kicker row">${icon('clock',15)} Revision history</div>
    ${versions.length>1?btn('Compare','compareVersions()','small','swap'):''}</div>
    ${versions.map((v,i)=>btn(`<b>v${v.number}</b> ${date(v.effective)}<span>${v.status}</span>`,`showRevision(${i})`,'wide ghost rev '+(i===index?'active':''))).join('')}`
  const prose=$('#source .prose'), highlight=prose.querySelector('mark')
  if (highlight) prose.scrollTop=Math.max(0,highlight.offsetTop-36)
  $('.rev.active').setAttribute('aria-current','true')
  if (scroll && window.innerWidth<=760) $('#source').scrollIntoView()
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
async function copySource(){
  const excerpt=$('#source mark') || $('#source .prose')
  try {
    await navigator.clipboard.writeText(excerpt.textContent)
    notify(excerpt.tagName==='MARK'?'Passage copied':'Source copied')
  } catch {
    const range=document.createRange()
    range.selectNodeContents(excerpt)
    const selection=window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    notify('Text selected. Use your device’s copy command.')
  }
}
function readSource(){
  const content=$('#source .prose').innerHTML
  modal(esc(current.title),`<p class="meta">Revision ${current.number} · ${current.status} · ${date(current.effective)}</p>
    <div class="prose">${content}</div>`,'Done',async()=>{})
  $('dialog').className='reader'
  $('dialog mark')?.scrollIntoView({block:'center'})
}
function aboutDemo(){
  modal('Browser demo',`<p>Explore fictional client records. Your edits stay in this tab and reset on reload.</p>
    <p>For persistent storage and optional MiniLM search, <a href="https://github.com/HasnatKhan010/briefshelf-search#run-locally">run BriefShelf locally</a>.</p>`,'Got it',async()=>{})
}
document.addEventListener('keydown',async e=>{
  if (e.key!=='/' || e.ctrlKey || e.altKey || e.metaKey || $('dialog').open ||
      e.target.matches('input,select,textarea,[contenteditable]')) return
  e.preventDefault()
  if (view!=='search') await navigate('search')
  $('#query input')?.select()
})
if (window.cloud) {
  query=''
  if(view==='search') view='library'
  document.querySelector('header .demo')?.remove()
  const detail=document.querySelector('footer > span')
  if(detail) detail.textContent='Shared collection'
  window.cloud.register({read:readShelf, write:writeShelf, refresh:start})
} else start()
