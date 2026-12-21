// Unity Editor controls in the reader's header (play, pause, stop, recompile) and its state in the
// status bar, while Unity has this project open. The worker runs the Unity CLI.
import type { ReaderLocation } from '../src/protocol'
import type { EditorState, UnityAction } from '../src/lib/unitycli'
import { svg, type IconName } from './icons'

export const UNITY_BAR_CSS = `
  .ubar { display: inline-flex; align-items: center; gap: 1px; padding: 0 4px; margin: 0 2px; border-radius: 6px; }
  .ubar[hidden] { display: none; }
  .ubar .ib.on { color: #4ec9b0; }
  .ubar .ib.wait { opacity: .5; pointer-events: none; }
  .ust { display: inline-flex; align-items: center; gap: 4px; }
  .ust[hidden] { display: none; }
  .ust .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--reader-muted); }
  .ust.playing .dot { background: #4ec9b0; }
  .ust.paused .dot { background: #d7ba7d; }
  .ust.failed .dot, .ust.busy .dot { background: #f48771; }
  .ust.busy .dot { background: #d7ba7d; animation: blink 1s steps(1) infinite; }
`

export type UnityBarContext = {
  headerSlot: HTMLElement
  statusSlot: HTMLElement
  location(): ReaderLocation | null
  toast(text: string): void
}

export function installUnityBar(ctx: UnityBarContext): { refresh(): void } {
  const bar = document.createElement('span')
  bar.className = 'ubar'
  bar.hidden = true
  const button = (icon: IconName, title: string, action: UnityAction) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'ib'
    b.title = title
    b.innerHTML = svg(icon, 14)
    b.addEventListener('click', () => void run(action))
    bar.append(b)
    return b
  }
  const play = button('play', 'Play in Unity', 'play')
  const pause = button('pause', 'Pause or resume', 'pause')
  const compile = button('hammer', 'Recompile scripts in Unity', 'recompile')
  ctx.headerSlot.prepend(bar)

  const status = document.createElement('span')
  status.className = 'st ust'
  status.hidden = true
  status.innerHTML = '<span class="dot"></span><span class="txt"></span>'
  ctx.statusSlot.prepend(status)

  let state: EditorState | null = null
  let running: UnityAction | null = null

  function draw(): void {
    bar.hidden = !state
    status.hidden = !state
    if (!state) return
    const playing = state.playMode === 'playing' || state.playMode === 'paused'
    play.innerHTML = svg(playing ? 'stop' : 'play', 14)
    play.title = playing ? 'Stop play mode' : state.compilationFailed ? 'Fix the compile errors to play' : 'Play in Unity'
    play.classList.toggle('on', playing)
    play.disabled = !playing && state.compilationFailed
    pause.disabled = !playing
    pause.classList.toggle('on', state.playMode === 'paused')
    compile.disabled = playing
    for (const b of [play, pause, compile]) b.classList.toggle('wait', !!running || state.compiling)
    const text = state.compiling ? 'Compiling…' : state.playMode === 'playing' ? 'Playing' : state.playMode === 'paused' ? 'Paused' : state.compilationFailed ? 'Compile errors' : 'Unity ready'
    status.className = `st ust${state.compiling ? ' busy' : state.playMode === 'playing' ? ' playing' : state.playMode === 'paused' ? ' paused' : state.compilationFailed ? ' failed' : ''}`
    status.querySelector('.txt')!.textContent = text
    status.title = `Unity Editor: ${text.toLowerCase()} · ${state.errors} errors, ${state.warnings} warnings in its console`
  }

  async function refresh(): Promise<void> {
    const loc = ctx.location()
    if (!loc) {
      state = null
      draw()
      return
    }
    try {
      const answer = await orca.plugin.request('unity.editor', { workspaceId: loc.workspaceId })
      state = answer.connected ? answer.state : null
    } catch {
      state = null
    }
    draw()
  }

  async function run(action: UnityAction): Promise<void> {
    const loc = ctx.location()
    if (!loc || running) return
    const real: UnityAction = action === 'play' && (state?.playMode === 'playing' || state?.playMode === 'paused') ? 'stop' : action
    running = real
    draw()
    try {
      const r = await orca.plugin.request('unity.run', { workspaceId: loc.workspaceId, action: real })
      if (!r.ok) ctx.toast(`Unity: ${r.reason ?? 'no answer'}`)
      else if (real === 'recompile') ctx.toast('Unity is recompiling')
    } catch (error) {
      ctx.toast(`Unity: ${(error as Error).message}`)
    } finally {
      running = null
      await refresh()
    }
  }

  setInterval(() => {
    if (document.visibilityState === 'visible') void refresh()
  }, 3000)
  return { refresh: () => void refresh() }
}
