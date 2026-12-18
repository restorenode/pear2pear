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

// The mascot logo: light and dark artwork follow the OS theme. 'top' is the top bar
// (simple face, recoloured for the top bar), 'hero' the full face for Welcome.
export function logo(kind, size) {
  const base = kind === 'top' ? 'brand/topbar-' : 'brand/mark-'
  const picture = document.createElement('picture')
  picture.className = 'logo'
  const dark = document.createElement('source')
  dark.media = '(prefers-color-scheme: dark)'
  dark.srcset = base + 'dark.svg'
  const img = document.createElement('img')
  img.src = base + 'light.svg'
  img.width = size
  img.height = size
  img.alt = ''
  picture.append(dark, img)
  return picture
}

// Channel icons (assets/channel-icons): 24 px grid, 1.8 stroke. Unknown keys = default.
export const CHANNEL_ICONS = [
  {
    key: 'default',
    name: 'Folder',
    d: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z'
  },
  {
    key: 'code',
    name: 'Code',
    d: 'M5 4h14a2 2 0 012 2v12a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2zM7 10l3 2.5L7 15M12.5 15H17'
  },
  {
    key: 'network',
    name: 'Network',
    d: 'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9S14.5 18.5 12 21c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z'
  },
  {
    key: 'language',
    name: 'Language',
    d: 'M3 5.5A1.5 1.5 0 014.5 4h8A1.5 1.5 0 0114 5.5v5a1.5 1.5 0 01-1.5 1.5H8l-3 2.5V12h-.5A1.5 1.5 0 013 10.5zM6.2 9.8L8.5 6l2.3 3.8M7 8.6h3M10 13v1.5a1.5 1.5 0 001.5 1.5H16l3 2.5V16h.5a1.5 1.5 0 001.5-1.5v-5A1.5 1.5 0 0019.5 8H15'
  },
  {
    key: 'ai',
    name: 'AI',
    d: 'M6.4 7.8l4.3 3.4M6.4 16.2l4.3-3.4M13.3 11.2l4.3-3.4M13.3 12.8l4.3 3.4M7 7a2 2 0 11-4 0 2 2 0 014 0zM7 17a2 2 0 11-4 0 2 2 0 014 0zM14 12a2 2 0 11-4 0 2 2 0 014 0zM21 7a2 2 0 11-4 0 2 2 0 014 0zM21 17a2 2 0 11-4 0 2 2 0 014 0z'
  },
  {
    key: 'camera',
    name: 'Photo',
    d: 'M4 8h3l1.5-2h7L17 8h3a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1zM12 10a3.5 3.5 0 100 7 3.5 3.5 0 000-7z'
  },
  {
    key: 'music',
    name: 'Music',
    d: 'M9 18V6l10-2v12M9 18a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0zM19 16a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0z'
  },
  {
    key: 'book',
    name: 'Reading',
    d: 'M4 5.5C6.5 4.5 9.5 4.5 12 6c2.5-1.5 5.5-1.5 8-.5V19c-2.5-1-5.5-1-8 .5-2.5-1.5-5.5-1.5-8-.5zM12 6v13.5'
  },
  {
    key: 'video',
    name: 'Video',
    d: 'M4 6h11a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V7a1 1 0 011-1zM16 10l5-3v10l-5-3'
  },
  {
    key: 'art',
    name: 'Art',
    d: 'M12 3a9 9 0 100 18c1.4 0 2-.9 2-1.8 0-1.3-1-1.7-1-2.7 0-1 .8-1.5 1.8-1.5H17a4 4 0 004-4c0-4.4-4-8-9-8zM7.5 11.5h.01M10 7.5h.01M14.5 7.5h.01'
  },
  {
    key: 'science',
    name: 'Science',
    d: 'M9 3h6M10 3v6l-5.5 9.5A1.5 1.5 0 005.8 21h12.4a1.5 1.5 0 001.3-2.5L14 9V3M7.5 15h9'
  },
  { key: 'fitness', name: 'Fitness', d: 'M6.5 8v8M3.5 10v4M17.5 8v8M20.5 10v4M6.5 12h11' }
]

export function channelGlyph(key, size = 18) {
  const entry = CHANNEL_ICONS.find((i) => i.key === key) || CHANNEL_ICONS[0]
  return svg(
    '0 0 24 24',
    size,
    `<path d="${entry.d}"/>`,
    'class="icon glyph" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"'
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
