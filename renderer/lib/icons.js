// Icons from the design handoff: 24 px grid, 1.8 stroke, currentColor.
// Pear marks use a 48 px grid; their fill follows CSS (color: var(--accent)).

const BODY =
  'M24 10C28.6 10 30.6 13.6 31.2 18.4C31.8 23 38 25.4 38 32.6C38 39.4 32 43.5 24 43.5C16 43.5 10 39.4 10 32.6C10 25.4 16.2 23 16.8 18.4C17.4 13.6 19.4 10 24 10Z'
const STEM = 'M24 10C24 7 25 5 27.5 3.5'
const BASE = 'M10.2 31H37.8C38 31.5 38 32 38 32.6C38 39.4 32 43.5 24 43.5C16 43.5 10 39.4 10 32.6Z'

const LINE = {
  sidebar: 'M4 5h16v14H4zM9.5 5v14',
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  plus: 'M12 5v14M5 12h14',
  link: 'M10 14a4 4 0 006 .5l3-3a4 4 0 00-5.7-5.7l-1.5 1.5M14 10a4 4 0 00-6-.5l-3 3a4 4 0 005.7 5.7l1.5-1.5',
  check: 'M5 12.5l4.5 4.5L19 7',
  upload: 'M12 20V9m-5 5l5-5 5 5M5 4h14',
  download: 'M12 4v11m-5-5l5 5 5-5M5 20h14',
  clock: 'M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18z',
  copy: 'M9 9h10v11H9zM5 15V4h10',
  key: 'M14 10a4 4 0 11-2-3.5M12 12l8 8M17 17l2-2',
  warning: 'M12 4l9 16H3zM12 10v4M12 17v.5',
  paste: 'M9 5h6v3H9zM9 6H6v15h12V6h-3',
  close: 'M6 6l12 12M18 6L6 18'
}

function svg(viewBox, size, inner, extra = '') {
  const template = document.createElement('template')
  template.innerHTML = `<svg width="${size}" height="${size}" viewBox="${viewBox}" aria-hidden="true" focusable="false" ${extra}>${inner}</svg>`
  return template.content.firstChild
}

export function icon(name, size = 18, strokeWidth = 1.8) {
  return svg(
    '0 0 24 24',
    size,
    `<path d="${LINE[name]}"/>`,
    `class="icon" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"`
  )
}

// kind: filled (on this device / complete) · half (syncing) · outline (not here yet)
// · dashed (waiting for a peer)
export function pear(kind = 'filled', size = 18) {
  const stem = `<path d="${STEM}" stroke="currentColor" stroke-width="3.5" fill="none" stroke-linecap="round"/>`
  let body
  if (kind === 'filled') body = `<path d="${BODY}" fill="currentColor"/>`
  else if (kind === 'half') {
    body = `<path d="${BASE}" fill="currentColor"/><path d="${BODY}" fill="none" stroke="currentColor" stroke-width="3.5"/>`
  } else if (kind === 'dashed') {
    body = `<path d="${BODY}" fill="none" stroke="currentColor" stroke-width="3.5" stroke-dasharray="6 5"/>`
  } else body = `<path d="${BODY}" fill="none" stroke="currentColor" stroke-width="3.5"/>`
  return svg('4 0 40 46', size, body + stem, `class="pear pear-${kind}"`)
}

// The two-pear logo; colors follow the theme through CSS variables.
export function logo(size = 26) {
  const one = (fill, stemPath) =>
    `<path d="${BODY}" fill="${fill}"/><path d="${stemPath}" stroke="${fill}" stroke-width="3" fill="none" stroke-linecap="round"/>`
  return svg(
    '0 0 48 48',
    size,
    `<g transform="rotate(-14 18 32) translate(-7 1) scale(.95)">${one('var(--logo-back)', STEM)}</g>` +
      `<g transform="rotate(14 30 32) translate(9 2) scale(.9)" fill-opacity=".93">${one('var(--logo-front)', 'M24 10C24 7 23 5 20.5 3.5')}</g>`,
    'class="logo"'
  )
}

export function spinner(size = 18) {
  return svg(
    '0 0 24 24',
    size,
    '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-opacity=".22" stroke-width="2.4"/><path d="M21 12a9 9 0 01-9 9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
    'class="spinner"'
  )
}
