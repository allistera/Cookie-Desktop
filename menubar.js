const bridge = window.__cookieMenuBar

const unreadBtn = document.getElementById('unread-btn')
const unreadDot = document.getElementById('unread-dot')
const unreadText = document.getElementById('unread-text')
const eventBtn = document.getElementById('event-btn')
const eventText = document.getElementById('event-text')
const eventTime = document.getElementById('event-time')
const tabTask = document.getElementById('tab-task')
const tabNote = document.getElementById('tab-note')
const quickForm = document.getElementById('quick-form')
const titleInput = document.getElementById('title-input')
const bodyInput = document.getElementById('body-input')
const dueWrap = document.getElementById('due-wrap')
const dueToday = document.getElementById('due-today')
const noteHint = document.getElementById('note-hint')
const submitBtn = document.getElementById('submit-btn')
const statusBar = document.getElementById('status-bar')
const statusText = document.getElementById('status-text')
const statusOpen = document.getElementById('status-open')
const openAppBtn = document.getElementById('open-app-btn')
const quitBtn = document.getElementById('quit-btn')

let kind = 'task'
let submitting = false
let nextEvent = null
let lastCreatedPath = ''

function setStatus(message, tone = '', openPath = '') {
  statusText.textContent = message
  statusBar.dataset.tone = tone
  lastCreatedPath = openPath
  statusOpen.hidden = !openPath
}

function updateSubmitState() {
  submitBtn.disabled = submitting || !titleInput.value.trim()
  submitBtn.textContent = submitting
    ? kind === 'task'
      ? 'Adding…'
      : 'Saving…'
    : kind === 'task'
      ? 'Add task'
      : 'Save note'
}

function setKind(nextKind) {
  kind = nextKind === 'note' ? 'note' : 'task'
  tabTask.setAttribute('aria-selected', String(kind === 'task'))
  tabNote.setAttribute('aria-selected', String(kind === 'note'))
  titleInput.placeholder = kind === 'task' ? 'Add a task…' : 'Note title…'
  bodyInput.placeholder = kind === 'task' ? 'Notes (optional)' : 'Write a note…'
  dueWrap.hidden = kind !== 'task'
  noteHint.hidden = kind !== 'note'
  setStatus('')
  updateSubmitState()
  titleInput.focus()
}

function renderState(state) {
  if (!state) return
  const unread = Number.isFinite(state.unread) && state.unread > 0 ? Math.trunc(state.unread) : 0
  unreadDot.dataset.active = String(unread > 0)
  unreadText.textContent = unread === 1 ? '1 unread email' : `${unread} unread emails`

  nextEvent = state.nextEvent || null
  if (nextEvent) {
    eventText.textContent = nextEvent.title
    eventTime.textContent = nextEvent.start
  } else {
    eventText.textContent = 'No more events today'
    eventTime.textContent = 'Calendar'
  }

  const dark =
    typeof state.isDark === 'boolean'
      ? state.isDark
      : window.matchMedia('(prefers-color-scheme: dark)').matches
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
}

function calendarPathForEvent(event) {
  if (!event) return '/calendar'
  const params = new URLSearchParams()
  if (event.date) params.set('date', event.date)
  if (event.id) params.set('event', event.id)
  const query = params.toString()
  return query ? `/calendar?${query}` : '/calendar'
}

async function handleSubmit(event) {
  if (event) event.preventDefault()
  const title = titleInput.value.trim()
  if (submitting || !title) return
  const submitKind = kind
  submitting = true
  setStatus(submitKind === 'task' ? 'Adding task…' : 'Saving note…')
  updateSubmitState()
  try {
    const result = await bridge.submitQuickAdd({
      kind: submitKind,
      title,
      body: bodyInput.value,
      dueToday: submitKind === 'task' && dueToday.checked,
    })
    const openPath = typeof result?.path === 'string' ? result.path : ''
    if (result?.ok) {
      if (kind === submitKind) {
        titleInput.value = ''
        bodyInput.value = ''
        if (submitKind === 'task') dueToday.checked = false
      }
      setStatus(submitKind === 'task' ? 'Task added' : 'Note saved', 'success', openPath)
      titleInput.focus()
    } else {
      setStatus(result?.error || 'Could not save right now.', 'error', openPath)
    }
  } catch {
    setStatus('Could not reach Cookie.', 'error')
  } finally {
    submitting = false
    updateSubmitState()
  }
}

tabTask.addEventListener('click', () => setKind('task'))
tabNote.addEventListener('click', () => setKind('note'))
titleInput.addEventListener('input', updateSubmitState)
quickForm.addEventListener('submit', handleSubmit)

titleInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && kind === 'note' && !event.metaKey && !event.ctrlKey) {
    event.preventDefault()
    bodyInput.focus()
  }
})

bodyInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault()
    void handleSubmit()
  }
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault()
    bridge.hide()
  }
})

unreadBtn.addEventListener('click', () => bridge.openPath('/inbox'))
eventBtn.addEventListener('click', () => bridge.openPath(calendarPathForEvent(nextEvent)))
statusOpen.addEventListener('click', () => {
  if (lastCreatedPath) bridge.openPath(lastCreatedPath)
})
openAppBtn.addEventListener('click', () => bridge.openApp())
quitBtn.addEventListener('click', () => bridge.quit())

bridge.onState(renderState)
bridge.onShown(() => {
  updateSubmitState()
  titleInput.focus()
})

updateSubmitState()
