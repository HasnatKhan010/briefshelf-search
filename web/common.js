const $ = selector => document.querySelector(selector)
const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c])
const icons = {
  library:'M3 4h4v16H3z M10 4h3v16h-3z M16 5l3-1 3 15-3 1z',
  bookmark:'M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4z',
  expand:'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  copy:'M9 9h11v12H9z M5 15H3V3h11v2',
  hybrid:'M2 8l10-5 10 5-10 5z M2 12l10 5 10-5M2 16l10 5 10-5',
  keyword:'M4 8V5h16v3M12 5v14m-4 0h8',
  semantic:'M7 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M22 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M16 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M6 9l5 7m3-1 5-8M7 7l10-2',
  plus:'M12 5v14M5 12h14',
  search:'M17 17l4 4 M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  book:'M4 4h6l2 2 2-2h6v15h-6l-2 2-2-2H4z M12 6v15',
  file:'M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6M9 17h4',
  folder:'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10H3z M3 10h18',
  x:'M6 6l12 12M6 18 18 6',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2',
  next:'M4 12h16m-6-6 6 6-6 6',
  link:'M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2M14 11a4 4 0 0 0-6 0l-4 4a4 4 0 1 0 6 6l2-2',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  check:'M4 12l5 5L20 6',
  swap:'M3 7h17l-4-4M21 17H4l4 4',
  undo:'M4 10h11a5 5 0 1 1 0 10h-3M9 5l-5 5 5 5',
  lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  minus:'M5 12h14',
  eye:'M2 12Q12 -3 22 12 12 27 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  trash:'M4 6h16M9 3h6M6 6l1 15h10l1-15M10 10v7M14 10v7',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  image:'M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M16 8h.1'
}
function icon(name, size=17) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`
}
function btn(label, action, style='', glyph='') {
  return `<button type="button" class="${style}" onclick="${action}">${glyph ? icon(glyph) : ''}${label}</button>`
}
function header(tabs, current, action) {
  $('nav').innerHTML = tabs.map(([id, name]) => btn(name, `navigate('${id}')`, id === current ? 'active' : '', {search:'search',library:'library',changes:'clock'}[id])).join('')
  $('nav .active').setAttribute('aria-current','page')
  $('#client').innerHTML = picker()
  $('#action').innerHTML = action
}
function options(rows, selected) {
  return rows.map(r => `<option ${selected === r.id ? 'selected' : ''} value="${r.id}">${esc(r.name)}</option>`).join('')
}
function notify(message) {
  const t = $('#toast')
  t.textContent = message
  t.hidden = false
  clearTimeout(window.toastTimer)
  window.toastTimer = setTimeout(() => t.hidden = true, 4000)
}
function fail(error) {
  if ($('dialog').open && $('#issue')) $('#issue').textContent = error.message
  else notify(error.message)
}
window.addEventListener('unhandledrejection', e => fail(e.reason))
function today() {
  const now = new Date()
  return new Date(now - now.getTimezoneOffset()*60000).toISOString().slice(0,10)
}
async function api(url, data, method) {
  if (window.demoApi) return window.demoApi(url, data)
  const config = {method:method || (data === undefined ? 'GET' : 'POST')}
  if (data instanceof FormData) config.body = data
  else if (data !== undefined) {
    config.headers = {'Content-Type':'application/json'}
    config.body = JSON.stringify(data)
  }
  const res = await fetch('/api/' + url, config)
  const result = await res.json()
  if (!res.ok) throw Error(Array.isArray(result.detail) ? result.detail[0].msg : result.detail || 'Request failed.')
  return result
}
function modal(title, content, submit, run) {
  const d = $('dialog')
  d.onclose = () => {
    if (!d.open) {
      d.replaceChildren()
      d.className = ''
    }
  }
  d.className = ''
  d.setAttribute('aria-labelledby','dialogTitle')
  d.innerHTML = `<form id="dialogForm"><div class="row spread"><h2 id="dialogTitle">${title}</h2>${btn('',"this.closest('dialog').close()", 'square ghost','x').replace('<button ', '<button aria-label="Close" ')}</div>
    ${content}<p role="alert" id="issue"></p><button class="primary wide">${submit}</button></form>`
  $('#dialogForm').onsubmit = async e => {
    e.preventDefault()
    const b = e.submitter
    if (b) b.disabled = true
    try {
      await run(new FormData(e.target))
      d.close()
    } catch (err) { fail(err) }
    finally { if (b) b.disabled = false }
  }
  d.showModal()
}
function save(name, value, mime='application/json') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([typeof value === 'string' ? value : JSON.stringify(value,null,2)], {type:mime}))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
async function readPacket(input, schema) {
  const file = input.files[0]
  if (!file || file.size > 20000) throw Error('Choose a small JSON handoff file.')
  const data = JSON.parse(await file.text())
  if (data.schema !== 'fieldwork.' + schema + '.v1') throw Error('This file is for a different step.')
  return data
}
const pct = (a,b) => b ? Math.round(100*a/b)+'%' : '—'
const date = s => new Date(s.length === 10 ? s+'T12:00' : s).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})
