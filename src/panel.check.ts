// `orca plugin check` renders the panel once per scenario with the worker on a fresh host.
import { defineCheck } from 'orca/testing'

const context = { workspaceId: 'identity:wt2:local:demo', branch: 'main', displayName: 'demo', terminals: [] }

export default defineCheck({
  noProject: {
    results: { 'workspace.readContext': null, 'workspace.list': { workspaces: [], truncated: false } },
    events: [{ event: 'workspace.changed', payload: { context: null } }]
  },
  unknownProject: {
    results: { 'workspace.readContext': context, 'workspace.list': { workspaces: [], truncated: false } },
    events: [{ event: 'workspace.changed', payload: { context } }]
  }
})
