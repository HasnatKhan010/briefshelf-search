let inbox = {queries:[], events:[]}

async function saveQuery() {
  const question = $('#query input').value.trim()
  if (!question) return notify('Enter a question first.')
  const scope = ws
  const data = await api(ws+'/changes', {query:question, mode})
  if (scope !== ws) return
  inbox = data
  notify('Query saved. Review updates in Changes.')
}

function rerun(i) {
  const saved = inbox.queries[i]
  query = saved.query
  mode = saved.mode
  navigate('search')
}

async function updateInbox(action, key) {
  const scope = ws
  await api(ws+'/changes/'+action+'/'+key, {})
  if (scope === ws && view === 'changes') await navigate('changes')
}

function quote(label, item) {
  return `<section><small>${label}</small>${item ?
    `<p>${esc(item.text)}</p>${btn(esc(item.title)+' · v'+item.number,
      'openRevision('+item.doc+','+item.revision+')','small','file')}
      ${item.conflicts.map(c=>'<p class="warn">Conflict · '+esc(c.title)+' · '+esc(c.text)+'</p>').join('')}` :
    '<p class="muted">No reliable match</p>'}</section>`
}

async function openRevision(doc, revision) {
  const id = renderId
  const rows = await api(ws+'/documents/'+doc)
  if (id !== renderId) return
  const r = rows.find(row => row.revision === revision)
  modal(esc(r.title)+' · v'+r.number, `<p>${date(r.effective)} · ${r.status}</p>
    <div class="prose">${esc(r.body)}</div>`, 'Close', async()=>{})
}

function renderChanges() {
  const pending = inbox.events.filter(e=>!e.acknowledged)
  const seen = inbox.events.filter(e=>e.acknowledged)
  const card = e => `<article class="box stack">
    <div class="row spread"><span class="tag ${e.kind==='Source removed'?'warn':''}">${e.kind}</span>
    <small>${esc(e.created)} UTC</small></div>
    <h3>${esc(e.query)} <small>· ${e.mode}</small></h3>
    <div class="grid quotes">${quote('Previous',e.previous)}${quote('Current at change',e.latest)}</div>
    ${e.acknowledged?'':btn('Acknowledge',`updateInbox('ack',${e.id})`,'primary')}
    </article>`
  $('#body').innerHTML = `<div class="split">
    <section class="stack"><h2>Saved queries</h2>
    ${inbox.queries.map((q,i)=>`<div class="box pad"><h3>${esc(q.query)}</h3>
      <div class="row top"><small>${q.mode}</small>${btn('Run','rerun('+i+')','small')}
      ${btn('Remove',`updateInbox('remove',${q.id})`,'small ghost')}</div></div>`).join('') ||
      `<div class="welcome">${icon('bookmark',24)}<p>Choose <b>Save query</b> after a search to track changes to the top passage.</p>
        ${btn('Search briefs',"navigate('search')",'small','search')}</div>`}</section>
    <section class="stack"><h2>Needs review · ${pending.length}</h2>
    ${pending.map(card).join('') || '<p>No pending changes.</p>'}
    ${seen.length?'<h2>Acknowledged</h2>'+seen.map(card).join(''):''}</section></div>`
}

// Bound the comparison matrix for very large files. Preserve every line on fallback.
function lineDiff(before, after) {
  const a = before.split(/\r?\n/), b = after.split(/\r?\n/)
  const n = a.length, m = b.length
  const lines = []
  const emit = (kind, value) => lines.push('<div class="diff-'+kind+'">'+
    ({add:'+ ',del:'− ',same:'  '})[kind]+esc(value)+'</div>')
  let i=0, j=0
  if (n*m <= 1000000) {
    const step=m+1, lengths = new Uint32Array((n+1)*step)
    for (let x=n-1;x>=0;x--) for (let y=m-1;y>=0;y--) {
      const k=x*step+y
      lengths[k] = a[x]===b[y] ? lengths[k+step+1]+1 : Math.max(lengths[k+step], lengths[k+1])
    }
    while (i<n && j<m) {
      const k=i*step+j
      if (a[i]===b[j]) { emit('same',a[i++]); j++ }
      else if (lengths[k+step]>=lengths[k+1]) emit('del',a[i++])
      else emit('add',b[j++])
    }
  } else {
    return '<p>Large comparison · complete versions</p><h3>Before</h3><pre>'+esc(before)+
      '</pre><h3>After</h3><pre>'+esc(after)+'</pre>'
  }
  while (i<n) emit('del',a[i++])
  while (j<m) emit('add',b[j++])
  return lines.join('')
}

function compareVersions() {
  const choices = versions.map((v,i)=>({id:i,name:'v'+v.number+' · '+date(v.effective)}))
  modal('Compare revisions', `<label>Before <select id="before">${options(choices,1)}</select></label>
    <label>After <select id="after">${options(choices,0)}</select></label>
    <div class="diff"></div>`, 'Done', async()=>{})
  function draw() {
    const a=$('#before').value, b=$('#after').value
    $('.diff').innerHTML = a===b?'Choose two different revisions.':lineDiff(versions[a].body,versions[b].body)
  }
  $('#before').onchange=$('#after').onchange=draw
  draw()
}
