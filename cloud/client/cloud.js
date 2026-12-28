(()=>{
'use strict'
const app=location.pathname.split('/')[1]
const labels={tasks:'BriefShelf',planner:'Tradeoff Lab',proofs:'Design Pick'}
const el=id=>document.getElementById(id)
const safe=s=>String(s).replace(/[&<>"']/g,x=>'&#'+x.charCodeAt(0)+';')
const params=new URLSearchParams(location.search)
const invite=params.get('join')
const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('fieldwork-session'):null
function reset(){
  blocked=true
  saved=changes
  document.body.replaceChildren()
  location.replace('/')
}
if(channel)channel.onmessage=()=>reset()
window.addEventListener('pageshow',event=>{if(event.persisted)reset()})
let space=params.get('space')||localStorage.getItem('fieldwork-space')
let adapter,version=0,changes=0,saved=0,busy=false,blocked=false,timer,account
const post=async(op,fields={})=>{
  const r=await fetch('/api/studio',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op,space,app,expectedAccount:account?.id,...fields})})
  const result=await r.json().catch(()=>({error:'Service unavailable. Check your connection.'}))
  if(!r.ok)throw Object.assign(new Error(result.error),{status:r.status})
  return result
}
const go=id=>location.assign('/?space='+id)
function action(id,fn){
  const node=el(id)
  node.onclick=async()=>{
    node.disabled=true
    try{await fn()}catch(e){alert(e.message)}finally{node.disabled=false}
  }
}
function mailForm(mode){
  const reset=mode==='reset'
  const needsPassword=reset||account?.password
  return `<form id="mailForm">
    <h2>${reset?'Reset password':'Verify your email'}</h2>
    <p>${reset?'Enter the address you verified in Account settings.':needsPassword?'Verify your email to unlock password recovery and email sign-in. Your teammates won’t see it.':'Confirm your contact address. Your passkey remains required to sign in.'}</p>
    <label>Email address<input id="address" type="email" required maxlength="254" autocomplete="email"></label>
    <button type="button" id="sendCode">Send code</button>
    <div id="codeFields" hidden>
      <label>Code from email<input autocomplete="one-time-code" id="mailCode" maxlength="24" spellcheck="false" required></label>
      ${needsPassword?`<label>${reset?'New password':'Current password'}<input id="mailPassword" type="password" required minlength="15" maxlength="256" autocomplete="${reset?'new':'current'}-password" placeholder="At least 15 characters"></label>`:''}
      <button class="solid" id="confirmCode">${reset?'Reset password':'Verify email'}</button>
    </div>
    <p role="status" id="mailStatus"></p>
    ${reset?'<button type="button" id="cancelReset">Back to sign in</button>':''}
  </form>`
}
function bindMail(reset,done){
  const status=el('mailStatus'),send=el('sendCode'),confirm=el('confirmCode'),address=el('address')
  const fields=el('codeFields')
  function disable(on){send.disabled=confirm.disabled=address.disabled=on}
  el('mailCode').required=false
  address.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();send.click()}}
  address.oninput=()=>{fields.hidden=true;el('mailCode').value='';status.textContent='';send.textContent='Send code'}
  send.onclick=async()=>{
    if(!address.reportValidity())return
    disable(true)
    try{
      await post(reset?'requestReset':'requestEmail',{email:address.value})
      fields.hidden=false
      el('mailCode').required=true
      send.textContent='Resend code'
      status.textContent=(reset?'If this address matches a verified password account, check your inbox.':'Check your inbox and spam folder.')+' Use the latest code within 15 minutes.'
      el('mailCode').focus()
    }catch(e){status.textContent=e.message}finally{disable(false)}
  }
  el('mailForm').onsubmit=async e=>{
    e.preventDefault()
    if(fields.hidden)return send.click()
    disable(true)
    try{
      await post(reset?'resetPassword':'verifyEmail',{email:address.value,code:el('mailCode').value,password:el('mailPassword')?.value})
      done(address.value)
    }catch(e){status.textContent=e.message}finally{disable(false)}
  }
}
function signin(){
  if(app){location.replace('/');return}
  el('hub').innerHTML=`<section class="welcome"><div><div class="eyebrow">Fieldwork / Studio</div>
    <h1>From client notes<br>to final proofs.</h1><p>Turn briefs into tasks, weigh options together and share designs for approval.</p>
    <div class="prints" aria-hidden="true"><i></i><i></i><i></i></div></div>
    <div class="login panel"><h2>${invite?'Join a workspace':'Your workspace'}</h2>
    <div class="methods"><button id="keyMode">Passkey</button><button id="passwordMode">Password</button></div>
    <div id="keys">
      <button id="login" class="solid">Sign in with a passkey →</button>
      <hr><label>New here? Enter your display name<input id="name" placeholder="Your name" maxlength="64" autocomplete="nickname"></label>
      <button id="register">Create account with a passkey</button>
      <small>Approve your device’s prompt. If you don’t have a passkey manager or Windows Hello, choose Password to create an account.</small>
    </div>
    <form id="passwordForm" hidden>
      <label><span id="identity">Username</span><input id="username" name="username" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="e.g. studio_24" required maxlength="32" minlength="3"></label>
      <label>Password<input id="password" name="password" type="password" minlength="15" maxlength="256" required placeholder="At least 15 characters"></label>
      <button type="button" id="forgot">Forgot password?</button>
      <small id="passwordHelp"></small>
      <button class="solid" id="submitPassword" type="submit"></button>
      <button id="switchPassword" type="button"></button>
    </form>
    <div id="recovery" hidden>${mailForm('reset')}</div>
    <p id="notice" role="alert"></p></div></section>`
  let creating=true
  const finish=()=>{
    channel?.postMessage('session')
    localStorage.removeItem('fieldwork-space')
    location.reload()
  }
  function usePassword(on){
    el('notice').textContent=''
    el('recovery').hidden=true
    el('identity').textContent=creating?'Username':'Username or verified email'
    el('username').maxLength=creating?32:254
    el('keys').hidden=on
    el('passwordForm').hidden=!on
    el('keyMode').setAttribute('aria-pressed',String(!on))
    el('passwordMode').setAttribute('aria-pressed',String(on))
    el('password').autocomplete=creating?'new-password':'current-password'
    el('passwordHelp').textContent=creating?
      'Use a unique username. Teammates see this name. Verify your email after signup for password recovery.':
      'For accounts created with a password. Choose Passkey if you originally used one.'
    el('submitPassword').textContent=creating?'Create account':'Sign in'
    el('switchPassword').textContent=creating?'Already registered? Sign in':'New here? Create account'
  }
  el('keyMode').onclick=()=>usePassword(false)
  el('passwordMode').onclick=()=>usePassword(true)
  el('switchPassword').onclick=()=>{
    creating=!creating
    el('password').value=''
    usePassword(true)
  }
  usePassword(params.get('method')==='password'||!window.PublicKeyCredential)
  function returnToLogin(){
    creating=false
    el('mailForm').reset()
    el('codeFields').hidden=true
    el('mailStatus').textContent=''
    el('password').value=''
    usePassword(true)
  }
  el('forgot').onclick=()=>{
    el('passwordForm').hidden=true
    el('recovery').hidden=false
    el('notice').textContent=''
    el('address').focus()
  }
  el('cancelReset').onclick=returnToLogin
  bindMail(true,email=>{
    returnToLogin()
    el('username').value=email
    el('notice').textContent='Password reset. All sessions were signed out. Sign in with your new password.'
  })
  if(params.get('method')==='reset'){usePassword(true);el('forgot').click()}
  function waiting(on){
    for(const id of ['login','register','keyMode','passwordMode','submitPassword','switchPassword'])el(id).disabled=on
  }
  el('passwordForm').onsubmit=async e=>{
    e.preventDefault()
    waiting(true)
    el('notice').textContent=creating?'Creating account…':'Signing in…'
    try{
      await post(creating?'passwordRegister':'passwordLogin',{username:el('username').value,password:el('password').value})
      finish()
    }catch(e){
      el('notice').textContent=e.message
      waiting(false)
    }
  }
  for(const op of ['register','login'])el(op).onclick=async()=>{
    const name=el('name').value.trim()
    if(op==='register'&&!name){el('name').focus();return}
    waiting(true)
    el('notice').textContent='Check your device for the passkey prompt…'
    try{
      const optionsJSON=await post(op+'Options',{name})
      const start=op==='register'?SimpleWebAuthnBrowser.startRegistration:SimpleWebAuthnBrowser.startAuthentication
      await post(op,{credential:await start({optionsJSON})})
      finish()
    }catch(e){
      const denied=['NotAllowedError','AbortError','NotSupportedError','SecurityError'].includes(e.name)||
        /timed out|not allowed|cancelled|not supported/i.test(e.message)
      el('notice').textContent=!denied?e.message:op==='register'?
        'Passkey setup didn’t finish. Retry and approve the prompt, or choose Password above to create your first account.':
        'Passkey sign-in didn’t finish. Retry using the device or password manager where you saved your passkey.'
      waiting(false)
    }
  }
}
async function open(){
  let result
  try{result=await post('home')}catch(e){if(e.status===401)return signin();throw e}
  const {spaces,user}=result
  account=user
  const room=spaces.find(s=>s.id===space)||spaces[0]
  if(app&&space&&room.id!==space)return go(room.id)
  space=room.id
  localStorage.setItem('fieldwork-space',space)
  const select=`<select id="spaces" aria-label="Team workspace">${spaces.map(r=>`<option value="${r.id}" ${r.id===space?'selected':''}>${safe(r.name)}</option>`).join('')}</select>`
  const links=Object.entries(labels).map(([key,name])=>`<a href="/${key}/?space=${space}" ${key===app?'aria-current="page"':''}>${name}</a>`).join('')
  if(app){
    document.body.insertAdjacentHTML('afterbegin',`<div id="cloudbar"><a href="/?space=${space}">◩ Fieldwork</a>${select}${links}<span role="status" id="sync">Opening…</span><button id="retrySync" hidden>Retry</button><button id="backup" hidden>Download edits</button></div>`)
    el('spaces').onchange=e=>location.assign('/'+app+'/?space='+e.target.value)
    action('backup',async()=>{
      const a=document.createElement('a')
      a.href=URL.createObjectURL(new Blob([JSON.stringify(await adapter.read())],{type:'application/json'}))
      a.download=app+'-unsynced.json'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),3000)
    })
    el('retrySync').onclick=()=>sync()
    await sync(true)
    const poll=async()=>{
      if(document.hidden||busy)return
      if(blocked){
        try{await post('read',{version})}
        catch(e){if(e.status===401||e.status===403)reset()}
      }else if(changes===saved)sync()
    }
    document.addEventListener('visibilitychange',poll)
    setInterval(poll,9000)
    return
  }
  const owner=room.owner===user.id
  el('hub').innerHTML=`<div class="account"><b>◩ Fieldwork</b><span>${safe(user.name)}</span><button id="logout">Sign out</button></div>
    ${invite?'<section class="panel"><h2>Workspace invitation</h2><p>Joining shares your display name with the team. Your personal workspace stays separate.</p><button id="join" class="solid">Join workspace</button></section>':''}
    <div class="desk"><div class="eyebrow">Studio / ${owner?'Owner':'Editor'}</div><h1>${safe(room.name)}</h1>
    <div class="account">${select}<button id="create">+ New workspace</button><button id="manage">Manage team</button></div></div>
    <section class="panel" id="people" hidden></section>
    <div class="suite">${Object.entries(labels).map(([id,name],i)=>`<a href="/${id}/?space=${space}"><div class="prints"><i></i></div>
    <h2>${name} ↗</h2><p>${['Find decisions and assign tasks from client notes.','Compare options against budgets and priorities.','Review designs and prepare a client proof.'][i]}</p></a>`).join('')}</div>
    <p>Everyone in this workspace can edit all three tools. Check the sync status before leaving.</p>
    <details id="settings"><summary>Account settings · ${user.email?'Email verified':'Verify email'}</summary>
      ${user.email?'<p>Verified email · '+safe(user.email)+'</p>':mailForm('verify')}<button id="all">Sign out everywhere</button> <button id="erase">Delete account</button></details>`
  el('spaces').onchange=e=>go(e.target.value)
  if(invite)action('join',async()=>go((await post('join',{token:invite})).id))
  action('create',async()=>{
    const name=prompt('Workspace name')?.trim()
    if(name)go((await post('create',{name})).spaces.at(-1).id)
  })
  const exit=async(op)=>{await post(op,{confirm:'DELETE'});channel?.postMessage('session');localStorage.removeItem('fieldwork-space');location.replace('/')}
  if(!user.email){
    bindMail(false,()=>location.reload())
    if(user.password)el('settings').open=true
  }
  action('logout',()=>exit('logout'))
  action('all',()=>exit('logoutAll'))
  action('erase',()=>{if(prompt('Permanently delete your account and all workspaces you own, including team data? Type DELETE.')==='DELETE')return exit('deleteAccount')})
  async function people(){
    const {people:members,invite:pending}=await post('members')
    const panel=el('people')
    panel.hidden=false
    panel.innerHTML=`<h2>Team access</h2><div id="members">${members.map(m=>`<p>${safe(m.name)} · ${m.id===room.owner?'Owner':'Editor'}
    ${owner&&m.id!==user.id?'<button id="kick'+m.id+'">Remove</button>':''}</p>`).join('')}</div>
    ${owner?`<p>Each link works once for 24 hours. Creating another link cancels the previous one.</p>
    <button id="invite" class="solid">Create invitation link</button> <button id="revoke" ${pending?'':'hidden'}>Cancel invitation</button>
    <input readonly hidden id="link" aria-label="Invitation link"><button id="destroy">Delete workspace</button>`:'<button id="leave">Leave workspace</button>'}`
    if(owner){
      for(const m of members)if(m.id!==user.id)action('kick'+m.id,async()=>{
        if(confirm('Remove this editor and cancel outstanding invitations?')){await post('remove',{member:m.id});await people()}
      })
      action('invite',async()=>{
        el('link').value=location.origin+'/?join='+(await post('invite')).token
        el('revoke').hidden=el('link').hidden=false
        el('link').select()
      })
      action('revoke',async()=>{await post('revoke');await people()})
      action('destroy',async()=>{if(prompt('Delete this entire workspace and its data for everyone? Type DELETE.')==='DELETE'){await post('destroy',{confirm:'DELETE'});location.replace('/')}})
    }else action('leave',async()=>{if(confirm('Leave this workspace?')){await post('leave');location.replace('/')}})
  }
  action('manage',people)
}
function status(text){el('sync').textContent=text}
function changed(){
  changes++
  if(blocked)return
  status('Saving…')
  clearTimeout(timer)
  timer=setTimeout(()=>sync(),750)
}
async function sync(first=false){
  if(busy||blocked)return
  busy=true
  try{
    if(changes!==saved){
      const n=changes,snapshot=await adapter.read()
      const result=await post('save',{version,snapshot})
      version=result.version
      saved=n
    }else{
      const data=await post('read',{version})
      if(changes!==saved){clearTimeout(timer);timer=setTimeout(()=>sync(),300);return}
      if(first||data.version!==version){
        if(!first&&(document.querySelector('dialog[open]')||document.activeElement.matches('input:focus,textarea:focus,select:focus'))){
          status('Update ready · click outside to refresh')
          return
        }
        document.querySelector('header').inert=document.querySelector('main').inert=true
        try{
          if(data.snapshot)await adapter.write(data.snapshot)
          version=data.version
          await adapter.refresh()
        }finally{document.querySelector('header').inert=document.querySelector('main').inert=false}
      }
    }
    el('backup').hidden=el('retrySync').hidden=true
    status(changes===saved?'Synced · v'+version:'Saving…')
  }catch(e){
    if(e.status===401||e.status===403){
      reset()
      return
    }
    blocked=e.status===409||first
    status(e.message+(first?' Reload to retry.':''))
    el('retrySync').hidden=blocked
    if(!blocked&&changes!==saved){clearTimeout(timer);timer=setTimeout(()=>sync(),15000)}
    el('backup').hidden=changes===saved
    return
  }finally{
    busy=false
  }
  if(changes!==saved)setTimeout(()=>sync(),750)
}
async function upload(file){
  const asset=crypto.randomUUID(),total=Math.ceil(file.size/2000000)
  for(let index=0;index<total;index++){
    const part=file.slice(index*2000000,(index+1)*2000000)
    const data=await new Promise((resolve,reject)=>{
      const reader=new FileReader()
      reader.onload=()=>resolve(reader.result.split(',')[1])
      reader.onerror=reject
      reader.readAsDataURL(part)
    })
    await post('upload',{asset,index,total,data})
  }
  return asset
}
async function download(asset){
  let total=1
  const parts=[]
  for(let index=0;index<total;index++){
    const part=await post('download',{asset,index})
    total=part.total
    parts.push(Uint8Array.from(atob(part.data),c=>c.charCodeAt(0)))
  }
  return new Blob(parts)
}
function fatal(e){document.body.textContent=e.message+' Reload to retry.'}
if(app){
  if(!location.hash)history.replaceState(null,'',location.pathname+location.search+'#'+app)
  window.cloud={register(a){adapter=a;open().catch(fatal)},changed,upload,download}
  addEventListener('beforeunload',e=>{if(changes!==saved){e.preventDefault();e.returnValue=true}})
  addEventListener('online',()=>{if(el('sync'))sync();else location.reload()})
}else open().catch(fatal)
})()
