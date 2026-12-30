import type { ReaderLocation } from '../src/protocol'
import { diffLines } from '../src/lib/diff'
import { AI_ACTIONS_MAX, DEFAULT_AI_ACTIONS } from '../src/lib/aiactions'

export const ACTION_CSS = `
.readerActions { background:var(--reader-pop); color:var(--reader-fg); border:1px solid var(--reader-border); border-radius:9px; padding:12px; font:13px system-ui; max-width:90vw; max-height:80vh; box-shadow:0 12px 32px #0006; }
.readerActions::backdrop { background:#0003 }
.readerActions h3 { margin:0 0 10px; font-size:13px; }
.readerActions button,.readerActions input,.readerActions select { font:inherit; border:1px solid var(--reader-border); border-radius:5px; background:var(--reader-bg); color:inherit; padding:6px; margin:3px; max-width:97%; }
.readerActions button { cursor:pointer; }
.readerActions button:hover,.readerActions button:focus { background:var(--reader-sel); }
.readerActions.menu button { display:block; text-align:left; width:260px; border:0; }
.readerActions pre { width:min(72vw,820px); max-height:43vh; overflow:auto; font:12px var(--reader-font); user-select:text; background:var(--reader-bg); padding:8px; }
.readerActions textarea { display:block; width:min(72vw,620px); height:180px; font:12px var(--reader-font); background:var(--reader-bg); color:inherit; border:1px solid var(--reader-border); border-radius:5px; padding:8px; resize:vertical; }
.readerActions p { margin:0 0 8px; color:var(--reader-muted); font-size:12px; max-width:620px; }
.readerActions .plus { color:#49b280 } .readerActions .minus { color:#e77878 }
`
function dialog(title: string) {
  const box = document.createElement('dialog')
  box.className = 'readerActions'
  const heading = document.createElement('h3')
  heading.textContent = title
  box.append(heading)
  document.body.append(box)
  box.onclose = () => box.remove()
  box.onclick = e => { if (e.target === box) box.close() }
  box.onkeydown = e => e.stopPropagation()
  return box
}
function button(text: string, run: () => void) {
  const b = document.createElement('button')
  b.textContent = text
  b.onclick = run
  return b
}
export function actions(items: [string, () => void][]) {
  const box = dialog('Quick Actions')
  box.classList.add('menu')
  for (const [label, run] of items) box.append(button(label, () => { box.close(); run() }))
  box.onkeydown = e => {
    e.stopPropagation()
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    const buttons = Array.from(box.querySelectorAll('button'))
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
    buttons[(i + buttons.length + (e.key === 'ArrowDown' ? 1 : -1)) % buttons.length].focus()
  }
  box.showModal()
}

/** The person's own AI actions, one per line. */
export function aiActionsDialog(current: string, save: (text: string) => void) {
  const box = dialog('AI actions')
  const help = document.createElement('p')
  help.textContent = 'One per line: Title = request. {name}, {file} and {lines} are filled in. The code goes along as a fragment, and nothing is sent until you press Send.'
  const area = document.createElement('textarea')
  area.spellcheck = false
  area.maxLength = AI_ACTIONS_MAX
  area.value = current
  box.append(help, area, button('Cancel', () => box.close()), button('Defaults', () => { area.value = DEFAULT_AI_ACTIONS }),
    button('Save', () => { box.close(); save(area.value) }))
  box.showModal()
  area.focus()
}

export function historyDialog(loc: ReaderLocation, current: string[], restore: (lines: string[]) => void) {
  const box = dialog('Local History · ' + loc.path)
  const status = document.createElement('div')
  const versions = document.createElement('select')
  const compare = document.createElement('select')
  versions.title = 'From snapshot'
  compare.title = 'Compare with'
  const pre = document.createElement('pre')
  const name = document.createElement('input')
  name.placeholder = 'Checkpoint name'
  name.maxLength = 64
  const checkpoint = button('Snapshot disk', () => void load(name.value.trim() || 'Checkpoint'))
  const clear = button('Clear history', () => {
    if (clear.textContent === 'Confirm clear') void load('', true)
    else clear.textContent = 'Confirm clear'
  })
  let previous: string[] = []
  const use = button('Restore to editor', () => { box.close(); restore(previous) })
  box.append(status, versions, ' → ', compare, pre, name, checkpoint, document.createElement('br'), clear, button('Cancel', () => box.close()), use)
  box.showModal()
  async function load(label = '', remove = false) {
    status.textContent = 'Loading…'
    clear.textContent = 'Clear history'
    use.disabled = clear.disabled = checkpoint.disabled = compare.disabled = versions.disabled = true
    try {
      const { snapshots, enabled, tooLarge } = await orca.plugin.request('history.list', { workspaceId: loc.workspaceId, path: loc.path, label, clear: remove })
      name.value = ''
      status.textContent = !enabled ? 'Recording disabled in Settings' : tooLarge ? 'File exceeds snapshot limit' : 'Compare versions · choose Editor to restore · Ctrl+S to save'
      versions.replaceChildren(...snapshots.map((s, i) => new Option(new Date(s.at).toLocaleString() + ' · ' + (s.label || 'Disk'), String(i))))
      checkpoint.disabled = !enabled || tooLarge
      compare.replaceChildren(new Option('Editor', ''), ...snapshots.map((s, i) => new Option(new Date(s.at).toLocaleString() + ' · ' + (s.label || 'Disk'), String(i))))
      compare.disabled = versions.disabled = clear.disabled = !snapshots.length
      pre.textContent = 'No snapshots'
      if (!snapshots.length) return
      const normalize = (s: string) => s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
      versions.selectedIndex = snapshots.length > 1 && normalize(snapshots[0].text) === current.join('\n') ? 1 : 0
      function draw() {
        previous = normalize(snapshots[versions.selectedIndex].text).split('\n')
        const target = compare.value === '' ? current : normalize(snapshots[Number(compare.value)].text).split('\n')
        const hunks = diffLines(previous, target, Math.min(1500, Math.floor(3000000 / (previous.length + target.length))))
        use.disabled = compare.value !== '' || hunks?.length === 0
        pre.textContent = hunks ? (hunks.length ? '' : 'No differences') : previous.join('\n')
        for (const h of hunks ?? []) {
          if (compare.value === '') pre.append(button('Restore this change', () => {
            const start = h.newStart - (h.newCount ? 1 : 0)
            const lines = [...current.slice(0, start), ...h.oldLines, ...current.slice(start + h.newCount)]
            box.close()
            restore(lines.length ? lines : [''])
          }))
          pre.append('@@ -' + h.oldStart + ' +' + h.newStart + ' @@\n')
          for (const [sign, lines] of [['-', h.oldLines], ['+', h.newLines]] as const) {
            if (!lines.length) continue
            const span = document.createElement('span')
            span.className = sign === '+' ? 'plus' : 'minus'
            span.textContent = sign + ' ' + lines.join('\n' + sign + ' ') + '\n'
            pre.append(span)
          }
        }
      }
      versions.onchange = compare.onchange = draw
      draw()
    } catch (e) { status.textContent = String(e) }
  }
  void load()
}
