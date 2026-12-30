// The "Changed" list: file names colored by the kind of change. Orca's `Tree` has no colors.
import { Box, Button, Stack, Text, type IconName, type Tone } from 'orca'
import { KIND_TITLES, type Change, type ChangeKind } from './lib/changes'
import type { FlatRow } from './lib/tree'

/** Orca refuses a panel over 5,000 nodes, and a row takes about 12. */
export const MAX_COLORED_ROWS = 250

const INDENT = 14

/** New is green, modified yellow, deleted red, as in Git clients. */
export const KIND_TONES: Record<ChangeKind, Tone> = {
  M: 'warning',
  A: 'success',
  U: 'success',
  D: 'danger',
  R: 'accent',
  '!': 'danger'
}

type Props = {
  rows: readonly FlatRow[]
  changeOf: (key: string) => Change | undefined
  icons: Record<ChangeKind, IconName>
  renamedFrom: (change: Change) => string
  selected: string
  onToggle: (item: { key: string; expanded: boolean }) => void
  onSelect: (item: { key: string }) => void
}

function Marks({ change, from }: { change: Change; from: string }) {
  return (
    <>
      <Box direction="row" gap="xs" shrink={false}>
        <Text size="xs" weight="semibold" tone={KIND_TONES[change.kind]}>
          {change.kind === '!' ? '! conflict' : change.kind}
        </Text>
        {change.added ? <Text size="xs" tone="success">{`+${change.added}`}</Text> : null}
        {change.removed ? <Text size="xs" tone="danger">{`−${change.removed}`}</Text> : null}
      </Box>
      {from ? <Text size="xs" muted truncate>{`← ${from}`}</Text> : null}
    </>
  )
}

export function ChangedList({ rows, changeOf, icons, renamedFrom, selected, onToggle, onSelect }: Props) {
  return (
    <Stack gap="none">
      {rows.map(({ item, depth, open }) => {
        const change = changeOf(item.key)
        return (
          <Box key={item.key} direction="row" align="center" gap="xs" radius="sm" background={item.key === selected ? 'muted' : 'none'}>
            {depth > 0 ? <Box width={depth * INDENT} shrink={false} /> : null}
            {change ? null : <Text size="xs" muted>{open ? '▾' : '▸'}</Text>}
            <Box minWidth={0}>
              {change ? (
                <Button
                  size="xs"
                  variant="ghost"
                  tone={KIND_TONES[change.kind]}
                  icon={icons[change.kind]}
                  tooltip={`${change.path} · ${KIND_TITLES[change.kind]}`}
                  onPress={() => onSelect({ key: item.key })}
                >
                  {item.label}
                </Button>
              ) : (
                <Button
                  size="xs"
                  variant="ghost"
                  icon="folder"
                  tooltip={open ? 'Close the folder' : 'Open the folder'}
                  onPress={() => onToggle({ key: item.key, expanded: !open })}
                >
                  {item.label}
                </Button>
              )}
            </Box>
            {change ? <Marks change={change} from={renamedFrom(change)} /> : <Text size="xs" muted>{item.description ?? ''}</Text>}
          </Box>
        )
      })}
    </Stack>
  )
}
