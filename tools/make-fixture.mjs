// Creates a small Unity-like Git project for checking Mini IDE by hand.
//
//   node tools/make-fixture.mjs [folder] [--force] [--no-git]
//
// Default folder: ../mini-ide-fixture next to this repository. --force recreates it, but only if
// it was made by this script (it holds a .mini-ide-fixture marker). --no-git writes the same files
// without a repository, for checking that the tree and search work without Git.
//
// What it leaves behind, for the «Изменённые» filter (7 scripts, 9 changes in total):
//   M  Assets/Scripts/Character/Player.cs        changed on disk
//   M  Assets/Scripts/UI/Player.cs               staged, then changed again (MM: counted once)
//   R  Assets/Scripts/Renamed.cs ← Old.cs        renamed with git mv
//   D  Assets/Scripts/Gone.cs                    deleted on disk
//   U  Assets/Scripts/New Feature/Новый скрипт.cs  new, not staged
//   A  Assets/Scripts/Added.cs                   new, staged
//   !  Assets/Scripts/Conflict.cs                merge conflict
//   and two non-scripts: Assets/Scenes/Main.unity and Assets/Scripts/Character/Player.cs.meta.
// Library/Cache.cs is ignored by .gitignore and must never show up.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const force = args.includes('--force')
const noGit = args.includes('--no-git')
const target = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(here, '..', '..', 'mini-ide-fixture'))
const MARKER = '.mini-ide-fixture'

if (existsSync(target)) {
  if (!force) {
    console.error(`${target} already exists. Pass --force to recreate it.`)
    process.exit(1)
  }
  if (!existsSync(path.join(target, MARKER))) {
    console.error(`${target} was not made by this script (no ${MARKER}); refusing to delete it.`)
    process.exit(1)
  }
  rmSync(target, { recursive: true, force: true })
}

const IDENTITY = ['-c', 'user.name=Mini IDE fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false']

function git(...gitArgs) {
  return execFileSync('git', [...IDENTITY, ...gitArgs], { cwd: target, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })
}

function write(rel, text) {
  const full = path.join(target, ...rel.split('/'))
  mkdirSync(path.dirname(full), { recursive: true })
  writeFileSync(full, text)
}

function script(name, body) {
  return `using UnityEngine;\n\npublic class ${name} : MonoBehaviour\n{\n${body}\n}\n`
}

const filler = Array.from({ length: 30 }, (_, i) => `    // line ${i + 1}`).join('\n')

mkdirSync(target, { recursive: true })
write(MARKER, 'Made by tools/make-fixture.mjs in orca-mini-ide.\n')
write('.gitignore', 'Library/\nTemp/\nLogs/\nobj/\n')
write('Assets/Scripts/Character/Player.cs', script('Player', `${filler}\n    public Vector3 velocity;\n\n    void Stop()\n    {\n        velocity = Vector3.zero;\n    }`))
write('Assets/Scripts/Character/Player.cs.meta', 'fileFormatVersion: 2\nguid: 1\n')
write('Assets/Scripts/Character/Movement.cs', script('Movement', '    void Update() { }'))
write('Assets/Scripts/UI/Player.cs', script('PlayerView', '    // A second Player.cs in another folder.'))
write('Assets/Scripts/UI/StopButton.cs', script('StopButton', '    public Player player;\n\n    void OnClick()\n    {\n        player.Stop();\n    }'))
write('Assets/Скрипты/Меню игры.cs', script('GameMenu', '    // Cyrillic folder and a space in the name.'))
write('Assets/Scripts/Old.cs', script('Old', '    // Will be renamed.'))
write('Assets/Scripts/Gone.cs', script('Gone', '    // Will be deleted.'))
write('Assets/Scripts/Conflict.cs', script('Conflict', '    int value = 0;'))
write('Assets/Scripts/Unchanged.cs', script('Unchanged', '    // Never changes.'))
write('Assets/Scenes/Main.unity', '%YAML 1.1\n--- !u!1 &1\nGameObject: {}\n')
write('Library/Cache.cs', '// Ignored by Git and excluded by Mini IDE.\n')

if (noGit) {
  console.log(`Fixture ready without Git: ${target}`)
  process.exit(0)
}

git('init', '-q', '-b', 'main')
git('add', '-A')
git('commit', '-q', '-m', 'Initial project')

// A merge conflict in Conflict.cs.
git('checkout', '-q', '-b', 'feature')
write('Assets/Scripts/Conflict.cs', script('Conflict', '    int value = 1; // feature'))
git('commit', '-q', '-am', 'Feature value')
git('checkout', '-q', 'main')
write('Assets/Scripts/Conflict.cs', script('Conflict', '    int value = 2; // main'))
git('commit', '-q', '-am', 'Main value')
try {
  git('merge', '-q', 'feature')
} catch {
  // expected: CONFLICT in Assets/Scripts/Conflict.cs
}

// Uncommitted changes of every kind.
write('Assets/Scripts/Character/Player.cs', script('Player', `${filler}\n    public Vector3 velocity;\n\n    void Stop()\n    {\n        velocity = Vector3.zero; // changed\n    }`))
write('Assets/Scripts/Character/Player.cs.meta', 'fileFormatVersion: 2\nguid: 2\n')
write('Assets/Scripts/UI/Player.cs', script('PlayerView', '    // staged change'))
git('add', 'Assets/Scripts/UI/Player.cs')
write('Assets/Scripts/UI/Player.cs', script('PlayerView', '    // staged change, then one more on disk'))
git('mv', 'Assets/Scripts/Old.cs', 'Assets/Scripts/Renamed.cs')
rmSync(path.join(target, 'Assets', 'Scripts', 'Gone.cs'))
write('Assets/Scripts/New Feature/Новый скрипт.cs', script('NewFeature', '    // Untracked.'))
write('Assets/Scripts/Added.cs', script('Added', '    // Staged new file.'))
git('add', 'Assets/Scripts/Added.cs')
write('Assets/Scenes/Main.unity', '%YAML 1.1\n--- !u!1 &1\nGameObject: { m_Name: Changed }\n')

console.log(`Fixture ready: ${target}`)
console.log(git('-c', 'core.quotepath=off', 'status', '--short'))
