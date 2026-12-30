// Where the person has been: Alt+← and Alt+→ across files, and the list of recent places.
export type Place = { path: string; line: number }

const NEAR = 5
const near = (a: Place | undefined, b: Place) => !!a && a.path === b.path && Math.abs(a.line - b.line) < NEAR

export class Trail {
  /** Newest first, for the list. */
  recent: Place[] = []
  private steps: Place[] = []
  private at = -1

  /** A place worth returning to. Going on from the middle forgets the places ahead, as in a browser. */
  visit(place: Place): void {
    this.touch(place)
    if (near(this.steps[this.at], place)) {
      this.steps[this.at] = place
      return
    }
    this.steps = [...this.steps.slice(0, this.at + 1), place].slice(-100)
    this.at = this.steps.length - 1
  }

  /** Only for the list: the person worked here without jumping. */
  touch(place: Place): void {
    this.recent = [place, ...this.recent.filter((p) => !near(p, place))].slice(0, 50)
  }

  /** One step back (-1) or forward (1) from where the person is now; null at the end. */
  go(delta: -1 | 1, now: Place): Place | null {
    if (!near(this.steps[this.at], now)) {
      // They moved without a jump: come back here on the way forward.
      if (delta === 1) return null
      this.steps = [...this.steps.slice(0, this.at + 1), now]
      this.at = this.steps.length - 1
    }
    const next = this.steps[this.at + delta]
    if (!next) return null
    this.at += delta
    return next
  }
}
