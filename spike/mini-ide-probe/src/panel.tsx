// Stage 0 probe panel: runs the worker's checks and shows each answer.
import {
  atom,
  Badge,
  Button,
  Callout,
  CodeView,
  Collapsible,
  Heading,
  plugin,
  read,
  Row,
  set,
  Spinner,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import type { ProbeCheck, ProbeTarget } from './protocol'

const checks = atom<ProbeCheck[]>([])
const target = atom<ProbeTarget | null>(null)
const opens = atom<ProbeCheck[]>([])
const busy = atom(false)
const failure = atom<string | null>(null)

async function runProbe(): Promise<void> {
  set(busy, true)
  set(failure, null)
  try {
    const answer = await plugin.request('probe.run', undefined, { timeoutMs: 120_000 })
    set(checks, answer.checks)
    set(target, answer.target)
  } catch (error) {
    const e = error as { code?: string; message?: string }
    set(failure, `${e.code ?? 'error'}: ${e.message ?? String(error)}`)
  } finally {
    set(busy, false)
  }
}

async function open(kind: 'probe.openEditor' | 'probe.openCli'): Promise<void> {
  const current = read(target)
  if (!current) return
  try {
    const result = await plugin.request(kind, current)
    set(opens, [...read(opens), result])
  } catch (error) {
    const e = error as { code?: string; message?: string }
    set(opens, [...read(opens), { id: kind, title: kind, ok: false, detail: `${e.code}: ${e.message}` }])
  }
}

export function setup(_ctx: PanelContext): void {
  void runProbe()
}

function CheckView({ item }: { item: ProbeCheck }) {
  return (
    <Collapsible title={`${item.ok ? '✓' : '✗'} ${item.title}`} defaultOpen={!item.ok}>
      <CodeView code={item.detail} language="json" wrap maxHeight="md" />
    </Collapsible>
  )
}

export default function Panel() {
  const list = read(checks)
  const file = read(target)
  const failed = list.filter((c) => !c.ok).length
  const error = read(failure)
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>Mini IDE · проба</Heading>
        {read(busy) ? (
          <Spinner label="Проверка" labelHidden />
        ) : (
          <Badge tone={failed ? 'warning' : 'success'}>{`${list.length - failed}/${list.length}`}</Badge>
        )}
      </Row>
      <Button icon="refresh" onPress={runProbe} disabled={read(busy)}>
        Повторить
      </Button>
      {error ? <Callout tone="danger" title="Воркер не ответил">{error}</Callout> : null}
      {list.map((item) => (
        <CheckView item={item} />
      ))}
      <Heading level={3}>Открытие файла</Heading>
      {file ? (
        <Stack gap="sm">
          <Text size="sm">{`${file.relPath} : ${file.line}`}</Text>
          <Row gap="xs" wrap>
            <Button variant="outline" onPress={() => open('probe.openEditor')}>
              editor.open
            </Button>
            <Button variant="outline" onPress={() => open('probe.openCli')}>
              CLI --line
            </Button>
          </Row>
          {read(opens).map((item) => (
            <CheckView item={item} />
          ))}
        </Stack>
      ) : (
        <Text muted size="sm">
          Нет файла для проверки: не найден корень проекта или скрипт длиной от 20 строк.
        </Text>
      )}
    </Stack>
  )
}
