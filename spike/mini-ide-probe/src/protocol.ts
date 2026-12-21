// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export {}

/** One probe result: what was checked, whether it worked, and what came back. */
export type ProbeCheck = { id: string; title: string; ok: boolean; detail: string }

/** A file and line the probe found, to try opening at a line. */
export type ProbeTarget = { workspaceId: string; root: string; relPath: string; line: number }

declare module 'orca' {
  interface PluginRequests {
    /** Runs every environment check on the focused workspace. */
    'probe.run': { output: { checks: ProbeCheck[]; target: ProbeTarget | null } }
    /** Opens the target with editor.open (no line). */
    'probe.openEditor': { input: ProbeTarget; output: ProbeCheck }
    /** Opens the target at its line through `orca file open --line`. */
    'probe.openCli': { input: ProbeTarget; output: ProbeCheck }
  }
}
