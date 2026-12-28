// Workspace and revision IDs keep checked lines tied to their original evidence.
const taskNotes=new Map()
async function taskDesk(id){
  const workspace=ws
  const main=$('#main')
  const docs=(await api(workspace+'/documents')).filter(d=>d.status==='active')
  const rows=[]
  for(const d of docs){
    if(id!==renderId) return
    const revisions=await api(workspace+'/documents/'+d.doc)
    const r=revisions.find(v=>v.status==='active'&&v.revision===d.revision)
    if(!r) continue
    const conflict=r.topic&&docs.some(x=>x.doc!==d.doc&&x.topic===r.topic)
    r.body.split(/\r?\n/).forEach((line,i)=>{
      const text=line.trim()
      if(!text) return
      const tag=/\b(due|deadline|handoff|before|by (mon|tue|wed|thu|fri|sat|sun)|tomorrow)\w*\b|\d{4}-\d\d-\d\d/i.test(text)?'Dates':
        /[$€£]|\b(budget|cost|invoice|payment|usd|pkr)\b/i.test(text)?'Money':
        /\b(todo|action|send|deliver|prepare|review|must|please|need|approve|share|update|confirm|schedule|assign|submit)\b|\[ \]/i.test(text)?'Actions':'Other'
      const key=[workspace,r.revision,i].join('/')
      if(!taskNotes.has(key)) taskNotes.set(key,{picked:false,done:false,owner:'',due:'',action:''})
      rows.push({text,tag,source:r.title+' · v'+r.number+' · line '+(i+1),note:taskNotes.get(key),conflict})
    })
  }
  if(id!==renderId)return
  main.innerHTML=`<h1>Action <em>list</em></h1><p class="sub">Find commitments in active documents. Check each line before adding it to your handoff.</p>
    <section class="work"><div class="toolshelf"><label class="button upload">Import files<input type="file" multiple accept=".txt,.md"></label>
    <small>${docs.length} active sources · TXT or Markdown · 250 KB each</small>
    <button class="primary" id="handoff">Download checklist</button></div>
    <div class="sheet"><div class="toolshelf"><input type="search" aria-label="Filter lines" placeholder="Filter lines">
    <select aria-label="Show lines">${['Suggestions','All lines','Actions','Dates','Money','Selected','Open tasks'].map(x=>'<option>'+x+'</option>').join('')}</select>
    <b id="total" role="status"></b></div><div class="hint">English keyword suggestions can miss commitments. Use All lines to review everything. Resolve shared fact keys before selecting them. ${window.cloud?'Assignments and completion are shared with your team.':'Export before reloading.'}</div>
    <div id="lines"></div></div></section>`
  const chosen=()=>rows.filter(r=>r.note.picked&&!r.conflict)
  const count=()=>{
    const selected=chosen()
    $('#total').textContent=selected.filter(r=>r.note.done).length+' done / '+selected.length+' selected'
    $('#handoff').disabled=!selected.length
  }
  const show=(limit=60)=>{
    const mode=$('.work select').value
    const q=$('.work input[type=search]').value.toLowerCase()
    const list=rows.filter(r=>(r.source+' '+r.text).toLowerCase().includes(q)&&
      (mode==='All lines'||mode===r.tag||mode==='Suggestions'&&r.tag!=='Other'||mode==='Selected'&&r.note.picked||
       mode==='Open tasks'&&r.note.picked&&!r.note.done))
    $('#lines').innerHTML=list.slice(0,limit).map(({source,text,tag,note:n,conflict},i)=>`
      <div class="taskline"><label><input type="checkbox" data-key="picked" ${n.picked?'checked':''} ${conflict?'disabled':''}>
      <span><small>${esc(source)} · ${conflict?'Check conflicting sources':tag}</small><br>${esc(text)}</span></label>
      <div class="assignment" ${n.picked&&!conflict?'':'hidden'}>
      <label>Next step<input data-key="action" maxlength="300" value="${esc(n.action)}"></label>
      <label>Owner<input data-key="owner" maxlength="80" value="${esc(n.owner)}"></label>
      <label>Due<input type="date" data-key="due" value="${esc(n.due)}"></label>
      <label>Done<input type="checkbox" data-key="done" ${n.done?'checked':''}></label></div></div>`).join('')||'<p>No matching lines. Import notes or switch to All lines.</p>'
    document.querySelectorAll('.taskline').forEach((el,i)=>el.oninput=e=>{
      const input=e.target,n=list[i].note
      n[input.dataset.key]=input.type==='checkbox'?input.checked:input.value
      window.cloud?.changed()
      el.lastElementChild.hidden=!n.picked
      if((mode==='Open tasks'||mode==='Selected')&&input.type==='checkbox')show(limit)
      else count()
    })
    if(list.length>limit){
      const more=document.createElement('button')
      more.textContent='Show more'
      more.onclick=()=>show(limit+60)
      $('#lines').append(more)
    }
    count()
  }
  $('.work select').onchange=$('.work input[type=search]').oninput=()=>show()
  const literal=s=>s.replace(/[\r\n]+/g,' ').replace(/[\\`*_[\]<>|&]/g,ch=>'\\'+ch)
  $('#handoff').onclick=async()=>{
    const active=(await api(workspace+'/documents')).filter(d=>d.status==='active')
    if(id!==renderId)return
    if(active.length!==docs.length||active.some(d=>!docs.some(old=>old.revision===d.revision))){
      await navigate('tasks')
      notify('Sources changed. Review the updated list before exporting.')
      return
    }
    save('handoff.md',chosen().map(({source,text,note:n})=>
    '- ['+(n.done?'x':' ')+'] '+[n.action||text,n.owner,n.due].filter(Boolean).map(literal).join(' · ')+'\n  > '+literal(text)+'\n  > '+literal(source)).join('\n\n'),'text/markdown')
  }
  $('.upload input').onchange=async e=>{
    const files=Array.from(e.target.files),errors=[]
    if(files.length>40)return notify('Choose up to 40 files.')
    e.target.disabled=true
    for(const file of files){
      const form=new FormData()
      form.set('title',file.name.slice(0,120))
      form.set('effective',today())
      form.set('topic','')
      form.set('file',file)
      try{await api(workspace+'/documents',form)}catch(err){errors.push(file.name+' — '+err.message)}
    }
    if(id!==renderId)return
    await navigate('tasks')
    notify('Imported '+(files.length-errors.length)+' of '+files.length+'. '+errors.slice(0,2).join(' '))
  }
  show()
}
