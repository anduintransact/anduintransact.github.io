/**
 * The pre-boarding page. The link is `https://anduintransact.github.io/#<token>`: the token
 * stays in the fragment, which the browser never sends to the host, and goes to the API in a
 * header. The page draws itself from what `GET /state` answers: the questions (none on a new
 * link for rejected documents), then the documents signed in DocuSign, and a last step where
 * the person reviews their answers, ticks the confirmation and submits. The link opens straight onto the form; the token is the key.
 * The last screen offers the signed copies to download.
 *
 * The layout is the redesign handoff "Signing screens (Anduin 2026 brand)": a navy rail on the
 * left with the steps (each done, current or upcoming; the current one holds that step's detail,
 * with Back / Continue at the rail's foot), and the step's work on a white stage to the right.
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
/** Where a new hire writes with a question (the same mailbox the e-mail names). */
const HR_MAILBOX = 'hr@anduintransact.com'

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
  svg.setAttribute('class', 'g')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
  use.setAttribute('href', '#i-' + name)
  svg.appendChild(use)
  return svg
}

const token = location.hash.slice(1)
const PREVIEW = token === 'preview'
// A new link pasted into a tab already on this page changes only the fragment, which does not
// reload the page: start over with the new token instead of keeping the old one.
window.addEventListener('hashchange', () => location.reload())

function headers(json) {
  const h = { 'x-invite-token': token }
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

/** Shows one screen: the opening line, a message, or the steps (the rail's body and a step's panel). */
function show(id) {
  $('loading').hidden = id !== 'loading'
  $('message').hidden = id !== 'message'
  $('rail-body').hidden = id !== 'form'
  if (id !== 'form') for (const p of [...Object.values(PANELS), 'done']) $(p).hidden = true
}

function message(title, text) {
  $('message-title').textContent = title
  $('message-text').textContent = text
  show('message')
}

const MESSAGES = {
  invalid: ['This link is no longer valid', 'This link does not exist or has expired. Please contact HR for a new one.'],
  submitted: ['We have received your form', 'This form was already submitted. HR will contact you if anything is missing.'],
  busy: ['Try again later', 'Too many requests. Please wait a few minutes and open the link again.'],
  down: ['Could not open the form', 'The service did not answer. Please try again in a few minutes.'],
}

async function load() {
  const res = await call('GET', '/state')
  const status = res.data && res.data.status
  if (status === 'open') return renderForm(res.data)
  if (status === 'submitted') return renderSubmitted(res.data)
  const m = MESSAGES[status] || MESSAGES.down
  message(m[0], m[1])
}

// ---- the steps: the questions, the documents (in DocuSign), the review ------------------------

let inputs = []
let docs = []          // [{ n, label, note }]
let specs = {}         // key → the question as the server described it, pattern included
let signingAutoOpened = false // the sign step opened DocuSign by itself once already
let steps = []         // [{ kind: 'form' }, { kind: 'sign' }?, { kind: 'finish' }]
let current = 0
let signed = false     // the documents are signed: the API asked DocuSign and it said completed
let displayName = ''
let submitted = false

/** "2 documents", "1 document". */
const docCount = () => `${docs.length} document${docs.length === 1 ? '' : 's'}`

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
  showWho(state.display_name)

  const sections = $('sections')
  sections.textContent = ''
  for (const step of state.steps) {
    const fields = state.fields.filter((f) => f.step === step.id)
    if (fields.length === 0) continue
    sections.appendChild(el('section', {}, [el('h2', { text: step.label }), el('div', { class: 'grid' }, fields.map((f) => fieldBlock(f, state.draft || {})))]))
  }
  specs = Object.fromEntries(state.fields.map((f) => [f.key, f]))
  inputs = Array.from(sections.querySelectorAll('input[data-key]'))
  inputs.forEach((i) => i.addEventListener('input', () => { saveDraftSoon(); updateSubmit() }))
  // Leaving a field saves at once; the draft the server holds is where we start from.
  inputs.forEach((i) => i.addEventListener('change', () => { saveDraft() }))
  lastSaved = JSON.stringify(collect())
  $('consent-text').textContent = state.consent_text
  $('consent').checked = false

  docs = (state.documents || []).map((d) => ({ n: d.n, label: d.label, note: d.note || null }))
  signed = state.signed === true
  // DocuSign's script starts loading now, while the questions are answered, not after the
  // signing session is asked for. A failure is retried when the signing step opens.
  if (docs.length && !signed && !PREVIEW && state.docusign_js) loadDocuSignScript(state.docusign_js).catch(() => {})
  renderSignDocs()
  steps = [...(inputs.length ? [{ kind: 'form' }] : []), ...(docs.length ? [{ kind: 'sign' }] : []), { kind: 'finish' }]

  $('banner').hidden = !PREVIEW
  show('form')
  go(0)
}

/** The person's name and initial at the right of the top bar. */
function showWho(name) {
  displayName = name || ''
  $('who-name').textContent = displayName
  $('who-avatar').textContent = (displayName.trim()[0] || '?').toUpperCase()
  $('who').hidden = !displayName
}

/**
 * One document as a row: its number, its name, a status line (signed or not) when `chip` is set,
 * HR's note behind a ? when `note` is set, and a download button except in HR's preview, which has
 * no link to fetch with. Returns the row and, when there is a note, the note's row to put under it.
 */
function docCard(d, { chip = false, note = false, status = $('status') } = {}) {
  const info = el('div', { class: 'txt' }, [el('div', { class: 'name', text: d.label })])
  if (chip) info.appendChild(el('div', { class: 'mono state' }))
  const actions = el('div', { class: 'acts' })
  const idx = String(docs.indexOf(d) + 1).padStart(2, '0')
  const card = el('li', { class: 'doc' }, [el('span', { class: 'idx', text: idx }), info, actions])
  let about = null
  if (note && d.note) {
    about = el('li', { class: 'about', hidden: true }, [el('p', { class: 'mono', text: 'Note from HR' }),
      ...d.note.split(/\n\s*\n/).map((t) => t.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean).map((t) => el('p', { text: t }))])
    const toggle = el('button', { type: 'button', class: 'ib', 'aria-expanded': 'false', 'aria-label': "What's this document?", title: "What's this document?", text: '?' })
    toggle.addEventListener('click', () => {
      about.hidden = !about.hidden
      card.classList.toggle('open', !about.hidden)
      toggle.setAttribute('aria-expanded', String(!about.hidden))
    })
    actions.appendChild(toggle)
  }
  if (!PREVIEW) {
    const download = el('button', { type: 'button', class: 'ib', 'aria-label': `Download ${d.label} (PDF)`, title: 'Download PDF' }, [icon('download', 16)])
    download.addEventListener('click', () => downloadDocument(d, download, status))
    actions.appendChild(download)
  }
  return about ? [card, about] : [card]
}

/** Every document's status line on the page: signed or not, as DocuSign last told the API. */
function updateChips(signedText = 'Signed') {
  for (const line of document.querySelectorAll('.doc .state')) line.textContent = signed ? signedText : 'Not signed yet'
}

/** The documents in the signing step's detail, each with its chip, HR's note and a download. */
function renderSignDocs() {
  const host = $('sign-docs')
  host.textContent = ''
  for (const d of docs) host.append(...docCard(d, { chip: true, note: true }))
}

/** The document as DocuSign holds it now, saved through a blob so the token header goes along. */
async function downloadDocument(d, button, status = $('status')) {
  button.disabled = true
  status.textContent = ''
  try {
    const res = await fetch(`${API}/doc/${d.n}`, { headers: headers(false) })
    if (!res.ok) throw new Error(String(res.status))
    const url = URL.createObjectURL(await res.blob())
    const a = el('a', { href: url, download: `${d.label}.pdf` })
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  } catch {
    status.textContent = 'Could not download the document, please try again.'
  } finally {
    button.disabled = false
  }
}

const PANELS = { form: 'panel-form', sign: 'panel-sign', finish: 'panel-finish' }
const DETAILS = { form: 'detail-form', sign: 'detail-sign', finish: 'detail-finish' }

/** Shows step `i`: its panel on the stage, its detail in the stepper and the buttons following it. */
function go(i) {
  current = Math.max(0, Math.min(steps.length - 1, i))
  const kind = steps[current].kind
  for (const k of Object.keys(PANELS)) { $(PANELS[k]).hidden = k !== kind; $(DETAILS[k]).hidden = k !== kind }
  $('stage').classList.toggle('signing', kind === 'sign')
  $('status').textContent = ''
  $('back').hidden = current === 0
  $('next').hidden = current === steps.length - 1
  $('submit').hidden = current !== steps.length - 1
  if (kind === 'finish') renderSummary()
  updateSide()
  $(PANELS[kind]).scrollTop = 0
  window.scrollTo({ top: 0 })
}

/** The current step's detail and buttons: what is left, whether it is done. */
function updateSide() {
  const step = steps[current]
  if (!step) return
  $('next').disabled = false
  if (step.kind === 'sign') {
    $('sign-lead').textContent = signed
      ? `${docs.length === 1 ? 'Your document is' : docCount()} signed in DocuSign`
      : `${docs.length === 1 ? 'Your document opens' : `${docCount()} open`} in DocuSign`
    updateChips()
    $('sign-tip').hidden = signed
    $('sign-tip').textContent = ''
    // Not the button's name: production DocuSign labels it Submit, the demo Finish signing.
    $('sign-tip').append(`When you have signed ${docs.length === 1 ? 'it' : docs.length === 2 ? 'both' : 'them all'}, click the button at the bottom of DocuSign to finish, then `, el('b', { text: 'Continue' }), '.')
    if (signed && !PREVIEW) showSignedDocs()
    else if (!$('ds-host').firstChild && $('ds-load').hidden) {
      dsMessage(PREVIEW ? ['DocuSign opens here', 'The candidate signs here when they click Sign documents.'] : ['Your documents open here', 'Click Sign documents to open them in DocuSign.'])
    }
    // Continue stays live before the signature: it asks DocuSign (see the click handler).
    // The documents open on arrival, once per visit: a person who left DocuSign, or saw it
    // fail, reopens it with the button rather than having it spring back at them.
    if (!signed && !PREVIEW && !signingAutoOpened && !$('ds-host').firstChild) {
      signingAutoOpened = true
      startSigning()
    }
  }
  if (step.kind === 'finish') updateSubmit()
  renderSteps()
}

/**
 * The steps on the rail, each with a square: done (a white square with a check, and a mono line on
 * what was done), current (coral, or the check once its work is done, with the step's detail under
 * the title) or upcoming (an empty square).
 */
function renderSteps() {
  const list = $('steps')
  // The step details go back beside the list before it is redrawn: cleared with it, they would
  // leave the document and getElementById would no longer find what is inside them.
  for (const id of Object.values(DETAILS)) $('status').before($(id))
  list.textContent = ''
  steps.forEach((s, k) => {
    const done = s.kind === 'sign' ? signed : s.kind === 'form' ? current > k || submitted : submitted
    const isCurrent = k === current && !submitted
    const title = s.kind === 'form' ? 'Your details' : s.kind === 'sign' ? (docs.length === 1 ? 'Sign your document' : 'Sign your documents') : 'Review and submit'
    const mark = el('span', { class: 'num', 'aria-hidden': 'true' })
    if (done) mark.appendChild(icon('check', 10))
    let body
    if (isCurrent) body = el('div', {}, [el('h1', { class: 'title', text: title }), $(DETAILS[s.kind])])
    else {
      body = el('div', { class: 'row' }, [el('span', { class: 'title', text: title })])
      if (done) body.appendChild(el('span', { class: 'mono', text: s.kind === 'form' ? 'Done' : s.kind === 'sign' ? `${docs.length} signed` : 'Submitted' }))
    }
    list.appendChild(el('li', { class: 'step' + (done ? ' done' : '') + (isCurrent ? ' current' : ''), 'aria-current': isCurrent ? 'step' : null }, [mark, body]))
  })
}

/** The review: the answers, read-only in the order they were asked, and the documents signed. */
function renderSummary() {
  const host = $('summary')
  host.textContent = ''
  $('finish-details').hidden = !inputs.length
  for (const i of inputs) {
    const label = $('sections').querySelector(`label[for="${i.id}"]`)
    host.append(el('dt', { text: label ? label.firstChild.textContent : i.id }), el('dd', { text: i.value.trim() || '—' }))
  }
  $('finish-docs').hidden = !docs.length
  const list = $('finish-doc-list')
  list.textContent = ''
  for (const d of docs) list.append(...docCard(d, { chip: true }))
  updateChips('Signed in DocuSign')
}

/** "Submit" waits for every required answer and the consent. */
function updateSubmit() {
  const filled = inputs.every((i) => !i.required || i.value.trim() !== '')
  $('submit').disabled = PREVIEW || !filled || !$('consent').checked
}
$('consent').addEventListener('change', updateSubmit)

$('back').addEventListener('click', () => go(current - 1))
$('next').addEventListener('click', () => {
  if ($('next').disabled) return
  if (steps[current].kind === 'sign' && !signed && !PREVIEW) {
    // Production DocuSign may never tell the page the signing ended (no sessionEnd), so Continue
    // asks the API, which asks DocuSign; the step only moves on once it says completed.
    $('next').disabled = true
    checkSigned().then(() => { if (signed) go(current + 1) })
    return
  }
  if (steps[current].kind === 'form' && !PREVIEW) {
    // Every answer checked before moving on, as the server will check it at submit: a bad
    // one found only then would send the person back here after they had signed.
    const errors = checkAnswers()
    if (Object.keys(errors).length) { showErrors(errors); $('status').textContent = 'Please check the highlighted questions.'; return }
    showErrors({})
    saveDraft()
  }
  go(current + 1)
})

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** Today on the person's own calendar, as YYYY-MM-DD. */
function todayIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function isRealDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(s + 'T00:00:00Z')
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}
/**
 * The server's checks (validate.ts `checkValues`), run here with the patterns the server sent,
 * so a wrong answer is flagged on this step. The server checks again at submit regardless.
 */
function checkAnswers() {
  const errors = {}
  const today = todayIso()
  for (const i of inputs) {
    const key = i.getAttribute('data-key')
    const f = specs[key]
    if (!f) continue
    const v = i.value.trim()
    if (!v) { if (!f.optional) errors[key] = 'Please fill this in.'; continue }
    if (v.length > f.max_length) { errors[key] = `At most ${f.max_length} characters`; continue }
    if (f.type === 'date') {
      if (!isRealDate(v)) { errors[key] = 'Enter a valid date'; continue }
      if (v > today) { errors[key] = 'The date cannot be in the future'; continue }
    }
    if (f.type === 'email' && !EMAIL_RE.test(v)) { errors[key] = 'Enter a valid e-mail address'; continue }
    if (f.pattern && !new RegExp(f.pattern.source, f.pattern.flags).test(v)) errors[key] = f.pattern.message
  }
  return errors
}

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
    // The link ran out while typing: say so now, not at submit, while the words are fresh.
    else if (res.status === 404) linkGone()
  } catch { /* the next pause tries again */ }
}
function linkGone() {
  clearTimeout(timer)
  message(MESSAGES.invalid[0], MESSAGES.invalid[1])
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveDraft() })

// ---- the documents, signed in DocuSign's Focused View -----------------------------------------

let docusignScript = null

/**
 * The cover over DocuSign's frame while it loads: the three stages, done up to `stage` (0 to 2),
 * that one turning. `title` replaces the stages with one line (checking the signature).
 */
function dsLoading(stage, title) {
  $('ds-msg').hidden = true
  $('ds-load').hidden = false
  $('ds-load-title').textContent = title || 'Getting your documents ready'
  $('ds-stages').hidden = !!title
  Array.from($('ds-stages').children).forEach((li, k) => {
    li.className = k < stage ? 'done' : k === stage ? 'cur' : ''
    const m = li.querySelector('.mk')
    m.textContent = ''
    if (k < stage) m.appendChild(icon('check', 10))
  })
}
/** The cover with a label, a title, a line and the Sign documents button: DocuSign closed or failed. */
function dsMessage([title, text], label = 'DocuSign') {
  $('ds-load').hidden = true
  $('ds-msg').hidden = false
  $('ds-msg-label').textContent = label
  $('ds-msg-title').textContent = title
  $('ds-msg-text').textContent = text
  $('sign-start').disabled = PREVIEW
}
/** No cover: DocuSign's own view shows. */
function dsClear() {
  $('ds-load').hidden = true
  $('ds-msg').hidden = true
}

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
  cancel: ['You left DocuSign before finishing', 'Click Sign documents to pick up where you stopped.'],
  decline: ['You declined to sign', 'Please contact HR if something in the documents is wrong.'],
  session_timeout: ['DocuSign timed out', 'Click Sign documents to open it again.'],
  ttl_expired: ['The DocuSign session expired', 'Click Sign documents to open it again.'],
}

async function startSigning() {
  if (PREVIEW || signed) return
  $('status').textContent = ''
  $('sign-start').disabled = true
  dsLoading(0)
  try {
    const res = await call('POST', '/signing-session')
    if (res.status === 404) { linkGone(); return }
    if (res.status === 409) { await checkSigned(); return }
    if (!res.ok || !res.data || !res.data.url) throw new Error((res.data && res.data.error) || 'session')
    dsLoading(1)
    await loadDocuSignScript(res.data.js_url)
    const docusign = await window.DocuSign.loadDocuSign(res.data.integration_key)
    const signing = docusign.signing({
      url: res.data.url,
      displayFormat: 'focused',
      style: {
        branding: { primaryButton: { backgroundColor: '#152A50', color: '#fff' } },
        signingNavigationButton: { finishText: 'Finish signing', position: 'bottom-center' },
      },
    })
    signing.on('ready', () => { dsClear() })
    signing.on('sessionEnd', (event) => {
      // The event's field name is not settled in DocuSign's docs: both spellings are read, and
      // the raw event is logged so a change shows in the console. Only /signing-check decides.
      console.log('[onboarding] DocuSign sessionEnd', event)
      const type = event && (event.sessionEndType || event.type)
      $('ds-host').textContent = ''
      if (type === 'signing_complete') { checkSigned(); return }
      dsMessage(SESSION_END[type] || ['DocuSign closed before the documents were signed', 'Click Sign documents to try again.'], 'DocuSign closed')
    })
    $('ds-host').textContent = ''
    dsLoading(2)
    // DocuSign asks a new signer to accept its e-signature disclosure before the documents and
    // says `ready` only after that, so the cover comes off once its frame has loaded (load does
    // not bubble; a capture listener on the host still hears it).
    $('ds-host').addEventListener('load', () => dsClear(), { capture: true, once: true })
    signing.mount('#ds-host')
  } catch {
    dsMessage(['Could not open DocuSign', 'Please try again in a moment, or contact HR if it keeps failing.'])
  }
}
$('sign-start').addEventListener('click', startSigning)

let signedShown = false

/**
 * Once signed, DocuSign's own view is gone: the signed documents take its place, dimmed, under a
 * card that says what to do next. Each is fetched like a download and framed as a blob (the
 * page's CSP allows blob: frames for this). A document that will not load leaves the card alone.
 */
async function showSignedDocs() {
  if (signedShown) return
  signedShown = true
  dsClear()
  const stack = el('div', { class: 'signed-docs', 'aria-hidden': 'true' })
  const cover = el('div', { class: 'signed-cover' }, [el('div', { class: 'card', role: 'status' }, [
    el('span', { class: 'mk big' }, [icon('check', 16)]),
    el('h2', { text: docs.length === 1 ? 'Your document is signed' : 'Your documents are signed' }),
    el('p', { text: 'Click Continue to review your details and submit.' }),
  ])])
  const host = $('ds-host')
  host.textContent = ''
  host.append(stack, cover)
  for (const d of docs) {
    try {
      const res = await fetch(`${API}/doc/${d.n}`, { headers: headers(false) })
      if (!res.ok) continue
      const url = URL.createObjectURL(await res.blob())
      stack.appendChild(el('iframe', { src: `${url}#toolbar=0&navpanes=0`, title: d.label, tabindex: '-1' }))
    } catch { /* the card on top still says what to do */ }
  }
}

/** Asks the API whether DocuSign has the envelope completed; the browser's word is not enough. */
async function checkSigned() {
  dsLoading(0, 'Checking with DocuSign…')
  let failed = null
  try {
    const res = await call('POST', '/signing-check')
    if (res.status === 404) { linkGone(); return }
    if (res.ok && res.data && res.data.signed) signed = true
    else failed = ['DocuSign has not confirmed the signature yet', 'Finish signing in DocuSign, then click Continue. Sign documents opens it again.']
  } catch {
    failed = ['Could not reach the service', 'Please try again.']
  }
  if (failed) dsMessage(failed)
  updateSide()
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

/**
 * The last screen: every step done in the stepper, and on the stage a check, what happens next
 * and each signed document to download. Also what a submitted link opens on later, so the
 * person can fetch their copies again.
 */
function renderDone() {
  submitted = true
  if (docs.length) signed = true // a link is only submitted once DocuSign confirmed the signature
  for (const k of Object.keys(PANELS)) { $(PANELS[k]).hidden = true; $(DETAILS[k]).hidden = true }
  $('stage').classList.remove('signing')
  $('actions').hidden = true
  $('status').textContent = ''
  renderSteps()

  const text = $('done-text')
  text.textContent = docs.length
    ? 'Thank you — your documents have been submitted to our HR team. They will review them and e-mail you the final copies soon. '
    : 'Thank you — your details have been submitted to our HR team. '
  text.append('If you have any questions, contact us at ', el('a', { href: `mailto:${HR_MAILBOX}`, text: HR_MAILBOX }), '.')
  // HR's preview has nothing to download.
  $('done-note').hidden = !docs.length || PREVIEW
  const grid = $('done-grid')
  grid.textContent = ''
  if (!PREVIEW) for (const d of docs) grid.append(...docCard(d, { status: $('done-status') }))
  $('done').hidden = false
  window.scrollTo(0, 0)
}

/** A link already submitted, opened again: the last screen, with the downloads. */
function renderSubmitted(state) {
  showWho(state.display_name)
  docs = (state.documents || []).map((d) => ({ n: d.n, label: d.label }))
  steps = [...(state.asks_questions ? [{ kind: 'form' }] : []), ...(docs.length ? [{ kind: 'sign' }] : []), { kind: 'finish' }]
  show('form')
  renderDone()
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
  if (!$('consent').checked) { status.textContent = 'Please tick the confirmation before submitting.'; return }
  submit.disabled = true
  try {
    const res = await call('POST', '/submit', {
      values: collect(), consent: true,
    })
    if (res.ok) {
      clearTimeout(timer)
      renderDone()
      return
    }
    submit.disabled = false
    if (res.status === 404) { linkGone(); return }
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
