// Tiny DOM helpers: h() builds elements, region() re-renders a container only when its
// inputs changed, keeping focus and scroll positions across re-renders.

export function h(tag, props, ...children) {
  const el = document.createElement(tag)
  for (const [name, value] of Object.entries(props || {})) {
    if (value === false || value === null || value === undefined) continue
    if (name === 'class') el.className = value
    else if (name === 'style' && typeof value === 'object') Object.assign(el.style, value)
    else if (name.startsWith('on') && typeof value === 'function') {
      el.addEventListener(name.slice(2).toLowerCase(), value)
    } else if (name in el && !name.startsWith('aria-') && !name.startsWith('data-')) {
      el[name] = value
    } else el.setAttribute(name, value === true ? '' : value)
  }
  append(el, children)
  return el
}

function append(el, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    if (Array.isArray(child)) append(el, child)
    else if (child instanceof Node) el.append(child)
    else el.append(document.createTextNode(String(child)))
  }
}

const memo = new WeakMap()

// Rebuilds `container` from `build()` only when `key` differs from last time.
// Elements with data-fid keep focus, and elements with data-sid keep scroll position.
export function region(container, key, build) {
  if (memo.get(container) === key) return false
  memo.set(container, key)

  const active = document.activeElement
  const focusId = container.contains(active) ? active.dataset.fid : null
  const scrolls = {}
  for (const el of container.querySelectorAll('[data-sid]')) scrolls[el.dataset.sid] = el.scrollTop

  container.replaceChildren(...[].concat(build()).filter(Boolean))

  for (const el of container.querySelectorAll('[data-sid]')) {
    if (scrolls[el.dataset.sid] !== undefined) el.scrollTop = scrolls[el.dataset.sid]
  }
  if (focusId) byFid(container, focusId)?.focus()
  return true
}

// Finds an element by data-fid without building a selector (ids hold file paths).
export function byFid(root, id) {
  for (const el of root.querySelectorAll('[data-fid]')) if (el.dataset.fid === id) return el
  return null
}

// Moves Tab focus inside `root` only (dialogs, overlay sidebar).
export function trapFocus(root, evt) {
  if (evt.key !== 'Tab') return
  const items = [
    ...root.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ].filter((el) => el.offsetParent !== null)
  if (items.length === 0) return
  const first = items[0]
  const last = items[items.length - 1]
  if (evt.shiftKey && document.activeElement === first) {
    evt.preventDefault()
    last.focus()
  } else if (!evt.shiftKey && document.activeElement === last) {
    evt.preventDefault()
    first.focus()
  }
}
