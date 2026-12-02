/**
 * The pre-boarding page. The link is `https://anduintransact.github.io/#<token>`: the token
 * stays in the fragment, which the browser never sends to the host, and goes to the API in a
 * header. The page draws itself from what `GET /state` answers: the questions (none on a new
 * link for rejected documents), then the documents signed in DocuSign, and a last step where
 * the person reviews their answers, ticks the confirmation and submits. The link opens straight onto the form; the token is the key.
 * The last screen offers the signed copies to download.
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

/** Shows one screen. */
function show(id) {
  for (const s of ['loading', 'message', 'form-wrap']) $(s).hidden = s !== id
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
let docs = []          // [{ n, label, note, company_signs }]
let specs = {}         // key → the question as the server described it, pattern included
let signingAutoOpened = false // the sign step opened DocuSign by itself once already
let steps = []         // [{ kind: 'form' }, { kind: 'sign' }?, { kind: 'finish' }]
let current = 0
let signed = false     // the documents are signed: the API asked DocuSign and it said completed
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
  specs = Object.fromEntries(state.fields.map((f) => [f.key, f]))
  inputs = Array.from(sections.querySelectorAll('input[data-key]'))
  inputs.forEach((i) => i.addEventListener('input', () => { saveDraftSoon(); updateSubmit() }))
  // Leaving a field saves at once; the draft the server holds is where we start from.
  inputs.forEach((i) => i.addEventListener('change', () => { saveDraft() }))
  lastSaved = JSON.stringify(collect())
  $('consent-text').textContent = state.consent_text
  $('consent').checked = false

  docs = (state.documents || []).map((d) => ({ n: d.n, label: d.label, note: d.note || null, company_signs: !!d.company_signs }))
  signed = state.signed === true
  renderSignDocs()
  steps = [...(inputs.length ? [{ kind: 'form' }] : []), ...(docs.length ? [{ kind: 'sign' }] : []), { kind: 'finish' }]

  const list = $('steps')
  list.textContent = ''
  steps.forEach(() => list.appendChild(el('li')))
  $('progress').hidden = false

  $('banner').hidden = !PREVIEW
  show('form-wrap')
  go(0)
}

/**
 * Each document by name in the signing step's panel: a ? beside the name opens HR's note when
 * there is one, and a download button fetches the PDF to read offline.
 */
function renderSignDocs() {
  const host = $('sign-docs')
  host.textContent = ''
  for (const d of docs) {
    const row = el('div', { class: 'doc-name' }, [icon('file', 15), el('span', { text: d.label })])
    host.appendChild(row)
    if (d.note) {
      const about = el('div', { class: 'about', hidden: true }, d.note.split(/\n\s*\n/).map((t) => t.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean).map((t) => el('p', { text: t })))
      const toggle = el('button', { type: 'button', class: 'icon-btn', 'aria-expanded': 'false', 'aria-label': "What's this document?", title: "What's this document?" }, [icon('help', 15)])
      toggle.addEventListener('click', () => { about.hidden = !about.hidden; toggle.setAttribute('aria-expanded', String(!about.hidden)) })
      row.appendChild(toggle)
      host.appendChild(about)
    }
    // HR's preview has no link to fetch with.
    if (!PREVIEW) {
      const download = el('button', { type: 'button', class: 'icon-btn', 'aria-label': `Download ${d.label} (PDF)`, title: 'Download PDF' }, [icon('download', 15)])
      download.addEventListener('click', () => downloadDocument(d, download))
      row.appendChild(download)
    }
  }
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
    if (signed && !PREVIEW) showSignedDocs()
    else if (!$('ds-host').firstChild) {
      $('ds-note').textContent = PREVIEW ? 'DocuSign opens here when the candidate clicks Sign documents.' : 'Click Sign documents to open them here.'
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
  $('side-title').textContent = 'Review and submit'
  const list = $('checklist')
  list.textContent = ''
  const row = (k, name, done) => {
    const circle = el('span', { class: 'circle' + (done ? ' done' : '') })
    if (done) circle.appendChild(icon('check', 12)); else circle.textContent = String(k)
    list.appendChild(el('div', { class: 'row' }, [circle, el('span', { class: 'name', text: name }), el('span', { class: 'state', text: done ? 'Done' : 'Not done yet' })]))
  }
  if (inputs.length) row(1, 'Your details', inputs.every((i) => !i.required || i.value.trim() !== ''))
  if (docs.length) row(inputs.length ? 2 : 1, docs.length === 1 ? `${docs[0].label}, signed in DocuSign` : `${docs.length} documents signed in DocuSign`, signed)
  updateSubmit()
}

/** The answers to review, read-only, in the order they were asked. */
function renderSummary() {
  const host = $('summary')
  host.textContent = ''
  if (!inputs.length) host.append(el('dd', { text: 'This link asks no questions. Tick the confirmation and submit.' }))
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

/** "Submit" waits for every required answer and the consent. */
function updateSubmit() {
  const filled = inputs.every((i) => !i.required || i.value.trim() !== '')
  $('submit').disabled = PREVIEW || !filled || !$('consent').checked
}
$('consent').addEventListener('change', updateSubmit)

$('back').addEventListener('click', () => go(current - 1))
$('next').addEventListener('click', () => {
  if ($('next').disabled) return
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
    if (res.status === 404) { linkGone(); return }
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

let signedShown = false

/**
 * Once signed, DocuSign's own view is gone: the signed documents take its place, dimmed, under a
 * line that says what to do next. Each is fetched like a download and framed as a blob (the
 * page's CSP allows blob: frames for this). A document that will not load leaves the line alone.
 */
async function showSignedDocs() {
  if (signedShown) return
  signedShown = true
  $('ds-note').textContent = ''
  const stack = el('div', { class: 'signed-docs', 'aria-hidden': 'true' })
  const cover = el('div', { class: 'signed-cover' }, [el('div', { class: 'signed-msg' }, [
    el('span', { class: 'circle done' }, [icon('check', 16)]),
    el('p', { class: 'title', text: docs.length === 1 ? 'Your document is signed' : 'Your documents are signed' }),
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
    } catch { /* the line on top still says what to do */ }
  }
}

/** Asks the API whether DocuSign has the envelope completed; the browser's word is not enough. */
async function checkSigned() {
  const status = $('status')
  $('ds-note').textContent = 'Checking with DocuSign…'
  try {
    const res = await call('POST', '/signing-check')
    if (res.status === 404) { linkGone(); return }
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
 * The last screen: a check, what happens next, and each signed document to download. Also
 * what a submitted link opens on later, so the person can fetch their copies again.
 */
function renderDone() {
  submitted = true
  $('form').hidden = true
  $('progress').hidden = true
  $('done-title').textContent = displayName ? `You're all set, ${displayName}` : "You're all set"
  const text = $('done-text')
  text.textContent = docs.length
    ? 'Thank you — your form is with HR. They will review your signed documents' +
      (docs.some((d) => d.company_signs) ? ', have Anduin sign them in DocuSign,' : '') + ' and e-mail you the final copies.'
    : 'Thank you — your form is with HR.'
  if (startDate) text.append(' See you on ', el('b', { text: longDate(startDate) }), '.')
  if (docs.length) text.append(' In the meantime, you can download what you signed below.')
  const grid = $('done-grid')
  grid.textContent = ''
  for (const d of docs) {
    const download = el('button', { type: 'button', class: 'icon-btn', 'aria-label': `Download ${d.label} (PDF)`, title: 'Download PDF' }, [icon('download', 15)])
    download.addEventListener('click', () => downloadDocument(d, download, $('done-status')))
    grid.appendChild(el('div', { class: 'done-card' }, [
      el('div', { class: 'tile' }, [icon('file', 16)]),
      el('div', { class: 'grow' }, [el('div', { class: 'name', text: d.label }), el('div', { class: 'meta', text: d.company_signs ? 'Signed by you · Anduin signs after HR’s review' : 'Signed by you' })]),
      download,
    ]))
  }
  $('done').hidden = false
  window.scrollTo(0, 0)
}

/** A link already submitted, opened again: the last screen, with the downloads. */
function renderSubmitted(state) {
  displayName = state.display_name || ''
  docs = (state.documents || []).map((d) => ({ n: d.n, label: d.label, company_signs: !!d.company_signs }))
  show('form-wrap')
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
