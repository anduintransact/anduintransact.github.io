/**
 * The pre-boarding page. The link is `https://anduintransact.github.io/#<token>`: the token
 * stays in the fragment, which the browser never sends to the host, and goes to the API in a
 * header. The page draws itself from what `GET /state` answers: the e-mail gate first, then
 * the questions, then the documents signed in DocuSign, and a last step where the person signs
 * the declaration of their answers and submits.
 *
 * The layout is the design handoff "onboarding portal (2a)": a top bar with the step
 * progress, the work on a grey canvas to the left, and an action panel to the right that
 * names the step, shows whether it is done, and carries Back / Continue.
 *
 * Plain browser JavaScript, one module, no build step: the file is served as written. The
 * documents are signed in DocuSign's Focused View, mounted on the page by DocuSign's own
 * script (loaded only when the person starts signing); whether they are signed is asked of
 * the API, which asks DocuSign, never taken from the browser.
 *
 * `#preview` instead of a token is HR's preview from HiveFin's invite dialog: the page waits
 * for its data from the frame's parent and never calls the API.
 */

const API = document.querySelector('meta[name="api-base"]').content.replace(/\/$/, '')
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

const $ = (id) => document.getElementById(id)
const el = (tag, attrs, children) => {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') node.className = v
    else if (k === 'text') node.textContent = v
    else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v === true ? '' : v)
  }
  for (const c of children || []) node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c)
  return node
}
/** One of the icons drawn once in index.html, at the given size. */
const icon = (name, size) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('class', 'ic')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
  use.setAttribute('href', '#i-' + name)
  svg.appendChild(use)
  return svg
}

// ---- session: kept for this tab only, so a reload within two hours needs no second unlock --

const token = location.hash.slice(1)
const PREVIEW = token === 'preview'
// A new link pasted into a tab already on this page changes only the fragment, which does not
// reload the page: start over with the new token instead of keeping the old one.
window.addEventListener('hashchange', () => location.reload())
const store = {
  get() { try { return sessionStorage.getItem('s:' + token) } catch { return null } },
  set(v) { try { sessionStorage.setItem('s:' + token, v) } catch { /* private mode: ask again next time */ } },
  clear() { try { sessionStorage.removeItem('s:' + token) } catch { /* nothing to clear */ } },
}

function headers(json) {
  const h = { 'x-invite-token': token }
  const s = store.get()
  if (s) h.authorization = 'Bearer ' + s
  if (json) h['content-type'] = 'application/json'
  return h
}

async function call(method, path, body) {
  const res = await fetch(API + path, {
    method, headers: headers(body !== undefined), body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = null }
  return { ok: res.ok, status: res.status, data }
}

// ---- the screens ----------------------------------------------------------------------------

let stopAurora = null

/** Shows one screen. The top bar is on every screen but the gate; the aurora runs only there. */
function show(id) {
  for (const s of ['loading', 'message', 'gate', 'form-wrap']) $(s).hidden = s !== id
  $('topbar').hidden = id === 'gate'
  if (id !== 'gate' && stopAurora) { stopAurora(); stopAurora = null }
}

function message(title, text) {
  $('message-title').textContent = title
  $('message-text').textContent = text
  show('message')
}

const MESSAGES = {
  invalid: ['This link is no longer valid', 'This link does not exist or has expired. Please contact HR for a new one.'],
  submitted: ['We have received your form', 'This form was already submitted. HR will contact you if anything is missing.'],
  locked: ['This link is locked', 'This link has been locked after too many wrong e-mail attempts. Please contact HR for a new one.'],
  busy: ['Try again later', 'Too many requests. Please wait a few minutes and open the link again.'],
  down: ['Could not open the form', 'The service did not answer. Please try again in a few minutes.'],
}

async function load() {
  const res = await call('GET', '/state')
  const status = res.data && res.data.status
  if (status === 'open') return renderForm(res.data)
  if (status === 'gate') return renderGate()
  const m = MESSAGES[status] || MESSAGES.down
  message(m[0], m[1])
}

function renderGate() {
  store.clear()
  show('gate')
  if (!stopAurora) stopAurora = startAurora($('aurora'))
  $('email').focus()
}

$('gate-form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const form = $('gate-form')
  const status = $('gate-status')
  const button = $('go')
  const email = $('email').value.trim()
  status.textContent = ''
  form.classList.remove('bad')
  if (!/\S+@\S+\.\S+/.test(email)) {
    form.classList.add('bad')
    status.textContent = 'Enter the e-mail address this link was sent to.'
    return
  }
  button.disabled = true
  try {
    const res = await call('POST', '/unlock', { email })
    if (res.ok && res.data && res.data.session) {
      store.set(res.data.session)
      show('loading')
      await load()
      return
    }
    form.classList.add('bad')
    if (res.status === 403) status.textContent = 'That e-mail does not match the address this link was sent to.'
    else if (res.status === 423) status.textContent = 'This link has been locked after too many wrong attempts. Please contact HR.'
    else if (res.status === 429) status.textContent = 'Too many attempts. Please wait a few minutes.'
    else if (res.status === 404) status.textContent = 'This link is no longer valid. Please contact HR for a new one.'
    else status.textContent = 'Could not check the address, please try again.'
  } catch {
    status.textContent = 'Could not connect, please try again.'
  } finally {
    button.disabled = false
  }
})

/**
 * HiveFin's sign-in AuroraBackground shader (components/auth/AuroraBackground.tsx), sized to
 * the gate. Returns the function that stops it. Skipped, leaving the CSS gradients, when the
 * person asked for reduced motion or WebGL is not there.
 */
function startAurora(canvas) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null
  const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl')
  if (!gl) return null
  const vs = 'attribute vec2 position;void main(){gl_Position=vec4(position,0.0,1.0);}'
  const fs = `precision mediump float;uniform float iTime;uniform vec2 iResolution;
#define NUM_OCTAVES 3
float rand(vec2 n){return fract(sin(dot(n,vec2(12.9898,4.1414)))*43758.5453);}
float noise(vec2 p){vec2 ip=floor(p);vec2 u=fract(p);u=u*u*(3.0-2.0*u);float res=mix(mix(rand(ip),rand(ip+vec2(1.0,0.0)),u.x),mix(rand(ip+vec2(0.0,1.0)),rand(ip+vec2(1.0,1.0)),u.x),u.y);return res*res;}
float fbm(vec2 x){float v=0.0;float a=0.3;vec2 shift=vec2(100.0);mat2 rot=mat2(cos(0.5),sin(0.5),-sin(0.5),cos(0.50));for(int i=0;i<NUM_OCTAVES;++i){v+=a*noise(x);x=rot*x*2.0+shift;a*=0.4;}return v;}
vec4 tanh4(vec4 x){vec4 e=exp(2.0*x);return (e-1.0)/(e+1.0);}
void main(){vec2 shake=vec2(sin(iTime*1.2)*0.005,cos(iTime*2.1)*0.005);
vec2 p=((gl_FragCoord.xy+shake*iResolution.xy)-iResolution.xy*0.5)/iResolution.y*mat2(6.0,-4.0,4.0,6.0);
vec2 v;vec4 o=vec4(0.0);float f=2.0+fbm(p+vec2(iTime*5.0,0.0))*0.5;
for(float i=0.0;i<35.0;i++){v=p+cos(i*i+(iTime+p.x*0.08)*0.025+i*vec2(13.0,11.0))*3.5+vec2(sin(iTime*3.0+i)*0.003,cos(iTime*3.5-i)*0.003);
float tailNoise=fbm(v+vec2(iTime*0.5,i))*0.3*(1.0-(i/35.0));
vec4 auroraColors=vec4(0.1+0.3*sin(i*0.2+iTime*0.4),0.3+0.5*cos(i*0.3+iTime*0.5),0.7+0.3*sin(i*0.4+iTime*0.3),1.0);
vec4 c=auroraColors*exp(sin(i*i+iTime*0.8))/length(max(v,vec2(v.x*f*0.015,v.y*1.5)));
float thin=smoothstep(0.0,1.0,i/35.0)*0.6;o+=c*(1.0+tailNoise*0.8)*thin;}
o=tanh4(pow(o/100.0,vec4(1.6)));gl_FragColor=o*1.5;}`
  const compile = (src, type) => {
    const s = gl.createShader(type)
    gl.shaderSource(s, src)
    gl.compileShader(s)
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null
  }
  const v = compile(vs, gl.VERTEX_SHADER), f = compile(fs, gl.FRAGMENT_SHADER)
  if (!v || !f) return null
  const prog = gl.createProgram()
  gl.attachShader(prog, v)
  gl.attachShader(prog, f)
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null
  gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  const pos = gl.getAttribLocation(prog, 'position')
  gl.enableVertexAttribArray(pos)
  gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0)
  const tLoc = gl.getUniformLocation(prog, 'iTime'), rLoc = gl.getUniformLocation(prog, 'iResolution')
  const size = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.max(1, canvas.clientWidth * dpr)
    canvas.height = Math.max(1, canvas.clientHeight * dpr)
    gl.viewport(0, 0, canvas.width, canvas.height)
  }
  size()
  const ro = window.ResizeObserver ? new ResizeObserver(size) : null
  if (ro) ro.observe(canvas)
  const t0 = Date.now()
  let raf = 0
  const loop = () => {
    gl.uniform1f(tLoc, (Date.now() - t0) * 0.001)
    gl.uniform2f(rLoc, canvas.width, canvas.height)
    gl.clearColor(0.043, 0.067, 0.125, 1.0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    raf = requestAnimationFrame(loop)
  }
  loop()
  return () => { cancelAnimationFrame(raf); if (ro) ro.disconnect() }
}

// ---- the steps: the questions, the documents (in DocuSign), the declaration --------------------

let inputs = []
let docs = []          // [{ n, label, note }]
let signingAutoOpened = false // the sign step opened DocuSign by itself once already
let steps = []         // [{ kind: 'form' }, { kind: 'sign' }?, { kind: 'finish' }]
let current = 0
let signed = false     // the documents are signed: the API asked DocuSign and it said completed
let signature = null   // the declaration's signature (drawn or typed), a PNG data URL
let method = 'drawn'   // how `signature` was made: 'drawn' | 'typed'
let signatureAt = null // when it was made, shown as "Signed October 25, 2026"
let displayName = ''
let startDate = null
let submitted = false

/** "1 October 2026" from an ISO date; the date as given when it does not parse. */
function longDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return iso
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}
/** "October 25, 2026": the day something was signed or sent, in the person's own time zone. */
function dayOf(date) {
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
}

function fieldBlock(f, draft) {
  const label = el('label', { for: f.key, text: f.label })
  if (f.optional) label.appendChild(el('span', { class: 'opt', text: ' (optional)' }))
  const input = el('input', {
    id: f.key, name: f.key, 'data-key': f.key, type: f.type, maxlength: String(f.max_length),
    autocomplete: f.autocomplete, inputmode: f.type === 'tel' ? 'tel' : null, required: !f.optional,
  })
  input.value = draft[f.key] || ''
  // Long answers get the row to themselves; short ones share a row.
  const wide = f.max_length > 60 || f.type === 'email'
  const block = el('div', { class: 'field' + (wide ? ' wide' : ''), 'data-field': f.key }, [label, input])
  if (f.hint) block.appendChild(el('small', { class: 'hint', text: f.hint }))
  block.appendChild(el('div', { class: 'err' }))
  return block
}

function renderForm(state) {
  displayName = state.display_name || ''
  startDate = state.start_date || null
  $('who-name').textContent = displayName
  $('who-avatar').textContent = (displayName.trim()[0] || '?').toUpperCase()
  $('who').hidden = false

  const sections = $('sections')
  sections.textContent = ''
  for (const step of state.steps) {
    const fields = state.fields.filter((f) => f.step === step.id)
    if (fields.length === 0) continue
    sections.appendChild(el('section', {}, [el('h2', { text: step.label }), el('div', { class: 'grid' }, fields.map((f) => fieldBlock(f, state.draft || {})))]))
  }
  inputs = Array.from(sections.querySelectorAll('input[data-key]'))
  inputs.forEach((i) => i.addEventListener('input', () => { saveDraftSoon(); updateSubmit() }))
  // Leaving a field saves at once; the draft the server holds is where we start from.
  inputs.forEach((i) => i.addEventListener('change', () => { saveDraft() }))
  lastSaved = JSON.stringify(collect())
  $('consent-text').textContent = state.consent_text
  $('consent').checked = false

  docs = (state.documents || []).map((d) => ({ n: d.n, label: d.label, note: d.note || null }))
  signed = state.signed === true
  renderSignDocs()
  steps = [{ kind: 'form' }, ...(docs.length ? [{ kind: 'sign' }] : []), { kind: 'finish' }]

  const list = $('steps')
  list.textContent = ''
  steps.forEach(() => list.appendChild(el('li')))
  $('progress').hidden = false

  $('banner').hidden = !PREVIEW
  show('form-wrap')
  go(0)
}

/** Each document by name in the signing step's panel, with HR's note when there is one. */
function renderSignDocs() {
  const host = $('sign-docs')
  host.textContent = ''
  for (const d of docs) {
    host.appendChild(el('div', { class: 'doc-name' }, [icon('file', 15), d.label]))
    if (!d.note) continue
    const about = el('div', { class: 'about', hidden: true }, d.note.split(/\n\s*\n/).map((t) => t.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean).map((t) => el('p', { text: t })))
    const toggle = el('button', { type: 'button', class: 'linkb', 'aria-expanded': 'false' }, [icon('help', 15), "What's this document?"])
    toggle.addEventListener('click', () => { about.hidden = !about.hidden; toggle.setAttribute('aria-expanded', String(!about.hidden)) })
    host.append(toggle, about)
  }
}

const PANELS = { form: 'panel-form', sign: 'panel-sign', finish: 'panel-finish' }
const SIDES = { form: 'side-form', sign: 'side-sign', finish: 'side-finish' }

/** Shows step `i`: one panel on the canvas, the side panel and the buttons following it. */
function go(i) {
  current = Math.max(0, Math.min(steps.length - 1, i))
  const kind = steps[current].kind
  for (const k of Object.keys(PANELS)) { $(PANELS[k]).hidden = k !== kind; $(SIDES[k]).hidden = k !== kind }
  $('status').textContent = ''
  $('back').hidden = current === 0
  $('next').hidden = current === steps.length - 1
  $('submit').hidden = current !== steps.length - 1
  if (kind === 'finish') renderSummary()
  updateSide()
  updateProgress()
  $('canvas').scrollTop = 0
  window.scrollTo({ top: 0 })
}

/** The side panel for the current step: its name, whether it is done, what is left. */
function updateSide() {
  const step = steps[current]
  if (!step) return
  $('side-step').textContent = `Step ${current + 1} of ${steps.length}`
  $('next').disabled = false
  if (step.kind === 'form') {
    $('side-title').textContent = 'Your details'
    return
  }
  if (step.kind === 'sign') {
    $('side-title').textContent = docs.length === 1 ? 'Sign your document' : 'Sign your documents'
    $('pill').classList.toggle('signed', signed)
    $('pill-text').textContent = signed ? 'Signed' : 'Not signed yet'
    $('sign-start').hidden = signed
    $('sign-start').disabled = PREVIEW
    if (!$('ds-host').firstChild) {
      $('ds-note').textContent = signed
        ? 'Your documents are signed. Continue to the last step.'
        : PREVIEW ? 'DocuSign opens here when the candidate clicks Sign documents.' : 'Click Sign documents to open them here.'
    }
    // HR's preview walks every step without signing; the candidate must sign first.
    $('next').disabled = !signed && !PREVIEW
    // The documents open on arrival, once per visit: a person who left DocuSign, or saw it
    // fail, reopens it with the button rather than having it spring back at them.
    if (!signed && !PREVIEW && !signingAutoOpened && !$('ds-host').firstChild) {
      signingAutoOpened = true
      startSigning()
    }
    return
  }
  $('side-title').textContent = 'Declaration'
  const list = $('checklist')
  list.textContent = ''
  const row = (k, name, done) => {
    const circle = el('span', { class: 'circle' + (done ? ' done' : '') })
    if (done) circle.appendChild(icon('check', 12)); else circle.textContent = String(k)
    list.appendChild(el('div', { class: 'row' }, [circle, el('span', { class: 'name', text: name }), el('span', { class: 'state', text: done ? 'Done' : 'Not done yet' })]))
  }
  row(1, 'Your details', inputs.every((i) => !i.required || i.value.trim() !== ''))
  if (docs.length) row(2, docs.length === 1 ? docs[0].label : `${docs.length} documents signed in DocuSign`, signed)
  $('sig-unsigned').hidden = !!signature
  $('sig-signed').hidden = !signature
  if (signature) {
    $('sig-preview').src = signature
    $('signed-on').textContent = 'Signed ' + dayOf(signatureAt || new Date())
  }
  updateSubmit()
}

/** The answers as the person will declare them, read-only, in the order they were asked. */
function renderSummary() {
  const host = $('summary')
  host.textContent = ''
  for (const i of inputs) {
    const label = $('sections').querySelector(`label[for="${i.id}"]`)
    host.append(el('dt', { text: label ? label.firstChild.textContent : i.id }), el('dd', { text: i.value.trim() || '—' }))
  }
}

/** The top bar's "Step N of M" and its segments: done, current, upcoming. */
function updateProgress() {
  $('step-text').textContent = `Step ${current + 1} of ${steps.length}`
  Array.from($('steps').children).forEach((li, k) => {
    const s = steps[k]
    const done = s.kind === 'sign' ? signed : s.kind === 'form' ? current > k || submitted : submitted
    li.className = done ? 'done' : k === current ? 'current' : ''
  })
}

/** "Submit" waits for every required answer, the signature and the consent. */
function updateSubmit() {
  const filled = inputs.every((i) => !i.required || i.value.trim() !== '')
  $('submit').disabled = PREVIEW || !filled || !signature || !$('consent').checked
}
$('consent').addEventListener('change', updateSubmit)

$('back').addEventListener('click', () => go(current - 1))
$('next').addEventListener('click', () => {
  if ($('next').disabled) return
  if (steps[current].kind === 'form' && !PREVIEW) {
    // Every required answer before moving on: the last step declares them.
    const missing = {}
    for (const i of inputs) if (i.required && !i.value.trim()) missing[i.getAttribute('data-key')] = 'Please fill this in.'
    if (Object.keys(missing).length) { showErrors(missing); $('status').textContent = 'Please answer the highlighted questions.'; return }
    showErrors({})
    saveDraft()
  }
  go(current + 1)
})

// Draft: saved a few seconds after typing stops, when a field is left, and when the tab is
// hidden, so closing it loses nothing. Only what changed is sent: the API counts every call,
// and typing must not spend the budget signing and the submit need.
let timer = null
let lastSaved = ''
function collect() {
  const out = {}
  inputs.forEach((i) => { out[i.getAttribute('data-key')] = i.value })
  return out
}
function saveDraftSoon() {
  if (PREVIEW) return
  clearTimeout(timer)
  timer = setTimeout(saveDraft, 4000)
}
async function saveDraft() {
  if (PREVIEW || submitted) return
  clearTimeout(timer)
  const values = collect()
  const json = JSON.stringify(values)
  if (json === lastSaved) return
  try {
    const res = await call('POST', '/draft', { values })
    if (res.ok) lastSaved = json
    // The session ran out while typing: say so now, not at submit, while the words are fresh.
    else if (res.status === 401) sessionExpired()
  } catch { /* the next pause tries again */ }
}
function sessionExpired() {
  clearTimeout(timer)
  message('Your session has expired', 'Please open the link again and enter your e-mail once more. What you typed before the session ended has been kept.')
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveDraft() })

// ---- the documents, signed in DocuSign's Focused View -----------------------------------------

let docusignScript = null

/** DocuSign's script, loaded once, from the URL the API named (and the CSP allows). */
function loadDocuSignScript(src) {
  if (!docusignScript) {
    docusignScript = new Promise((resolve, reject) => {
      const s = el('script', { src })
      s.addEventListener('load', resolve)
      s.addEventListener('error', () => { docusignScript = null; reject(new Error('script')) })
      document.head.appendChild(s)
    })
  }
  return docusignScript
}

const SESSION_END = {
  cancel: 'You left DocuSign before finishing. Click Sign documents to pick up where you stopped.',
  decline: 'You declined to sign in DocuSign. Please contact HR if something in the documents is wrong.',
  session_timeout: 'DocuSign timed out. Click Sign documents to open it again.',
  ttl_expired: 'The DocuSign session expired. Click Sign documents to open it again.',
}

async function startSigning() {
  if (PREVIEW || signed) return
  const status = $('status')
  const button = $('sign-start')
  status.textContent = ''
  button.disabled = true
  $('ds-note').textContent = 'Opening DocuSign…'
  try {
    const res = await call('POST', '/signing-session')
    if (res.status === 401) { sessionExpired(); return }
    if (res.status === 409) { await checkSigned(); return }
    if (!res.ok || !res.data || !res.data.url) throw new Error((res.data && res.data.error) || 'session')
    await loadDocuSignScript(res.data.js_url)
    const docusign = await window.DocuSign.loadDocuSign(res.data.integration_key)
    const signing = docusign.signing({
      url: res.data.url,
      displayFormat: 'focused',
      style: {
        branding: { primaryButton: { backgroundColor: '#2e6bd6', color: '#fff' } },
        signingNavigationButton: { finishText: 'Finish signing', position: 'bottom-center' },
      },
    })
    signing.on('ready', () => { $('ds-note').textContent = '' })
    signing.on('sessionEnd', (event) => {
      // The event's field name is not settled in DocuSign's docs: both spellings are read, and
      // the raw event is logged so a change shows in the console. Only /signing-check decides.
      console.log('[onboarding] DocuSign sessionEnd', event)
      const type = event && (event.sessionEndType || event.type)
      $('ds-host').textContent = ''
      if (type === 'signing_complete') { checkSigned(); return }
      $('ds-note').textContent = ''
      status.textContent = SESSION_END[type] || 'DocuSign closed before the documents were signed. Click Sign documents to try again.'
      button.disabled = false
    })
    $('ds-host').textContent = ''
    signing.mount('#ds-host')
  } catch {
    $('ds-note').textContent = ''
    status.textContent = 'Could not open DocuSign. Please try again in a moment, or contact HR if it keeps failing.'
    button.disabled = false
  }
}
$('sign-start').addEventListener('click', startSigning)

/** Asks the API whether DocuSign has the envelope completed; the browser's word is not enough. */
async function checkSigned() {
  const status = $('status')
  $('ds-note').textContent = 'Checking with DocuSign…'
  try {
    const res = await call('POST', '/signing-check')
    if (res.status === 401) { sessionExpired(); return }
    if (res.ok && res.data && res.data.signed) {
      signed = true
      status.textContent = ''
    } else {
      status.textContent = 'DocuSign has not confirmed the signature yet. Wait a moment, then click Sign documents again.'
    }
  } catch {
    status.textContent = 'Could not reach the service, please try again.'
  }
  $('ds-note').textContent = ''
  $('sign-start').disabled = false
  updateSide()
  updateProgress()
}

// ---- the signature dialog: the declaration's signature, drawn or typed ----------------------

const veil = $('veil')
const pad = $('sig')
const ctx = pad.getContext('2d')
const INK = '#0d3b8c'
let drawing = false
let dirty = false

function sizeCanvas() {
  const ratio = window.devicePixelRatio || 1
  const rect = pad.getBoundingClientRect()
  pad.width = Math.round(rect.width * ratio)
  pad.height = Math.round(rect.height * ratio)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.scale(ratio, ratio)
  ctx.lineWidth = 2
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = INK
  dirty = false
}
function openPad() {
  if (PREVIEW) return
  veil.classList.add('open')
  if (!$('sig-name').value) $('sig-name').value = plainName(displayName)
  renderStyles()
  showTab(tab)
}
function closePad() { veil.classList.remove('open') }
$('sig-open').addEventListener('click', openPad)
$('sig-again').addEventListener('click', openPad)

// --- typed: the name in a script font, drawn to a PNG like the pad's ---------------------
const STYLES = [
  { id: 'qwigley', family: 'Sig Qwigley', label: 'Style 1' },
  { id: 'kristi', family: 'Sig Kristi', label: 'Style 2' },
  { id: 'caveat', family: 'Sig Caveat', label: 'Style 3' },
  { id: 'apple', family: 'Sig Apple', label: 'Style 4' },
  { id: 'zeyada', family: 'Sig Zeyada', label: 'Style 5' },
]
let tab = 'draw'
let styleId = STYLES[0].id

/** The name without diacritics, the way a Vietnamese name is signed on an English letter. */
function plainName(name) {
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').trim()
}

function showTab(which) {
  tab = which
  $('tab-draw').classList.toggle('current', tab === 'draw')
  $('tab-type').classList.toggle('current', tab === 'type')
  $('tab-draw').setAttribute('aria-selected', String(tab === 'draw'))
  $('tab-type').setAttribute('aria-selected', String(tab === 'type'))
  $('pane-draw').hidden = tab !== 'draw'
  $('pane-type').hidden = tab !== 'type'
  if (tab === 'draw') sizeCanvas()
  else $('sig-name').focus()
}
$('tab-draw').addEventListener('click', () => showTab('draw'))
$('tab-type').addEventListener('click', () => showTab('type'))

function renderStyles() {
  const name = $('sig-name').value.trim() || 'Your name'
  const host = $('styles')
  host.textContent = ''
  for (const s of STYLES) {
    const button = el('button', { type: 'button', class: 'style' + (s.id === styleId ? ' current' : ''), role: 'radio', 'aria-checked': String(s.id === styleId) }, [
      el('span', { class: 'sample', text: name }), el('span', { class: 'which', text: s.label }),
    ])
    button.querySelector('.sample').style.fontFamily = `'${s.family}', cursive`
    button.addEventListener('click', () => { styleId = s.id; renderStyles() })
    host.appendChild(button)
  }
}
$('sig-name').addEventListener('input', renderStyles)

/** The typed name as a PNG data URL, sized to the text, transparent background. */
async function typedSignature(name, family) {
  const size = 96
  // Regular weight, spelled out: a browser must not synthesise bold for a single-weight face.
  const font = `400 ${size}px '${family}', cursive`
  try { await document.fonts.load(font, name) } catch { /* the fallback font draws instead */ }
  const c = document.createElement('canvas')
  const g = c.getContext('2d')
  g.font = font
  const m = g.measureText(name)
  const pad = size * 0.25
  c.width = Math.ceil(m.width + pad * 2)
  c.height = Math.ceil(size * 1.5)
  g.font = font
  g.fillStyle = INK
  g.textBaseline = 'alphabetic'
  g.fillText(name, pad, size * 1.05)
  return c.toDataURL('image/png')
}

function point(e) {
  const r = pad.getBoundingClientRect()
  return { x: e.clientX - r.left, y: e.clientY - r.top }
}
pad.addEventListener('pointerdown', (e) => {
  pad.setPointerCapture(e.pointerId)
  drawing = true
  const p = point(e)
  ctx.beginPath()
  ctx.moveTo(p.x, p.y)
})
pad.addEventListener('pointermove', (e) => {
  if (!drawing) return
  const p = point(e)
  ctx.lineTo(p.x, p.y)
  ctx.stroke()
  dirty = true
})
pad.addEventListener('pointerup', () => { drawing = false })
pad.addEventListener('pointercancel', () => { drawing = false })
$('clear').addEventListener('click', sizeCanvas)
$('cancel').addEventListener('click', closePad)
veil.addEventListener('click', (e) => { if (e.target === veil) closePad() })
$('apply').addEventListener('click', async () => {
  const status = $('pad-status')
  let next
  if (tab === 'draw') {
    if (!dirty) { status.textContent = 'Please sign in the box first.'; return }
    next = trimmedPad()
    method = 'drawn'
  } else {
    const name = $('sig-name').value.trim()
    if (!name) { status.textContent = 'Please type your name first.'; return }
    const style = STYLES.find((s) => s.id === styleId) || STYLES[0]
    next = await typedSignature(name, style.family)
    method = 'typed'
  }
  status.textContent = ''
  signature = next
  signatureAt = new Date()
  closePad()
  updateSide()
})

/** The drawing cropped to its ink, with a small margin, so the declaration shows it tight. */
function trimmedPad() {
  const w = pad.width, h = pad.height
  const data = ctx.getImageData(0, 0, w, h).data
  let minX = w, minY = h, maxX = -1, maxY = -1
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3] > 0) {
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  if (maxX < 0) return pad.toDataURL('image/png')
  const margin = Math.round(Math.min(w, h) * 0.04)
  const sx = Math.max(0, minX - margin), sy = Math.max(0, minY - margin)
  const sw = Math.min(w, maxX + margin + 1) - sx, sh = Math.min(h, maxY + margin + 1) - sy
  const c = document.createElement('canvas')
  c.width = sw
  c.height = sh
  c.getContext('2d').drawImage(pad, sx, sy, sw, sh, 0, 0, sw, sh)
  return c.toDataURL('image/png')
}

// ---- submit ---------------------------------------------------------------------------------

function showErrors(errors) {
  for (const i of inputs) {
    const key = i.getAttribute('data-key')
    const box = i.closest('.field')
    const msg = errors && errors[key]
    box.classList.toggle('bad', !!msg)
    box.querySelector('.err').textContent = msg || ''
  }
  const first = $('sections').querySelector('.field.bad input')
  if (first) first.focus()
}

/** The last screen: a check, the start date, one card per document and one for the details. */
function renderDone() {
  submitted = true
  const now = new Date()
  $('form').hidden = true
  $('progress').hidden = true
  $('done-title').textContent = displayName ? `You're all set, ${displayName}` : "You're all set"
  const text = $('done-text')
  text.textContent = docs.length ? 'Thank you — your documents are signed and HR has your details.' : 'Thank you — HR has your details.'
  if (startDate) text.append(' See you on ', el('b', { text: longDate(startDate) }), '.')
  const grid = $('done-grid')
  grid.textContent = ''
  const card = (name, meta) => el('div', { class: 'done-card' }, [el('div', { class: 'tile' }, [icon('file', 16)]), el('div', {}, [el('div', { class: 'name', text: name }), el('div', { class: 'meta', text: meta })])])
  docs.forEach((d) => grid.appendChild(card(d.label, 'Signed in DocuSign')))
  grid.appendChild(card('Your details', 'Submitted ' + dayOf(now)))
  $('done').hidden = false
  window.scrollTo(0, 0)
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault()
  if (PREVIEW) return
  const status = $('status')
  const submit = $('submit')
  status.textContent = ''
  showErrors({})
  if (docs.length && !signed) {
    go(steps.findIndex((s) => s.kind === 'sign'))
    $('status').textContent = 'Please sign the documents before submitting.'
    return
  }
  if (!signature) { status.textContent = 'Please sign the declaration first.'; return }
  if (!$('consent').checked) { status.textContent = 'Please tick the confirmation before submitting.'; return }
  submit.disabled = true
  try {
    const res = await call('POST', '/submit', {
      values: collect(), signature_png: signature, signature_method: method, consent: true,
    })
    if (res.ok) {
      clearTimeout(timer)
      renderDone()
      return
    }
    submit.disabled = false
    if (res.status === 401) { sessionExpired(); return }
    if (res.data && res.data.errors) {
      go(0)
      showErrors(res.data.errors)
      $('status').textContent = 'Please check the highlighted fields.'
    } else status.textContent = (res.data && res.data.error) || 'Could not submit, please try again.'
  } catch {
    submit.disabled = false
    status.textContent = 'Could not connect, please try again.'
  }
})

// ---- start ----------------------------------------------------------------------------------

if (PREVIEW) {
  // HiveFin's invite dialog frames this page and hands it the data the real invite would
  // carry, so HR previews the page itself. Only the frame's parent is heard.
  let announce = null
  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || !e.data || e.data.type !== 'onboarding-preview') return
    clearInterval(announce)
    renderForm(e.data.state)
  })
  // Announced until the data arrives: the dialog may start listening after the frame loaded.
  const ready = () => window.parent.postMessage({ type: 'onboarding-preview-ready' }, '*')
  ready()
  announce = setInterval(ready, 500)
  setTimeout(() => clearInterval(announce), 20_000)
} else if (!TOKEN_RE.test(token)) {
  message('This link is incomplete', 'Please copy the whole link from the e-mail HR sent you, or ask HR to send it again.')
} else {
  load().catch(() => message(MESSAGES.down[0], MESSAGES.down[1]))
}
