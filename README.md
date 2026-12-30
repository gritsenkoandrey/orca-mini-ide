# Mini IDE for Orca

A **Scripts** panel in Orca's right sidebar and a **Reader** for `.cs` files: the project's script tree, a filter for uncommitted changes, search by file name and by text, and comfortable Rider-style code reading with "add to chat" for agents. Built for Unity projects on Windows, but works with any local project.

Your code goes nowhere: everything is read and searched locally, in a separate Node.js process on your machine. Code reaches a chat only when you send it there.

## Features

### Scripts panel

- **Script tree.** Only files with the configured extensions (`.cs` by default) and the folders leading to them. `.meta` files and Unity's service folders (`Library`, `Temp`, `Logs`, `obj`, `bin`, `Build`, `Builds`, `node_modules`, `.git`) are hidden. Click or Enter opens a file. A folder holding only another folder shares its row (`Assets/Scripts`), and with a filter or a search each folder shows its number of files. Expanded folders and the selection are remembered per project.
- **Changed · N.** Uncommitted script changes, on disk and staged: new files, renames, deletions and conflicts. Letters as in VS Code: M modified, A added, U untracked, D deleted, R renamed (with the old name), ! conflict; next to it the lines added and removed since the last commit (`M +12 −3`), and the totals under the list. File names are colored by the change: new files green, modified yellow, deleted and conflicts red, renamed in the theme's accent color. The list has no arrow-key navigation (use **Tab** and **Enter**); above 250 rows and in text search it is the plain tree, without colors. The repository may be the opened folder (or a folder above it) or sit inside it, up to three levels down, as when the folder keeps docs next to the Unity project; several nested repositories add up. The Git index is never changed.
- **Search by file name** (the page icon next to the field). A query without `/` matches the name, with `/` the path (`UI/Menu`). Case-insensitive.
- **Search text in code** (the `<>` icon). Literal text, with **Aa** (match case) and **W** (whole word). The first 200 matches, then "More". Works together with Changed.
- **Open at a line.** Clicking a match opens the file with the cursor on that line.
- **Reveal in tree.** The file icon in the header reveals the file last opened from the panel. A filter or search hiding it is cleared for a moment; "Back to results" restores it.

- **New script.** The **+** in the header makes a C# script from a template: MonoBehaviour, ScriptableObject, class, interface, struct or enum. It starts in the folder of the script last opened, follows the namespace and line endings of the scripts there, and never overwrites a file. Unity makes the `.meta`.

### Reader

- **File types.** C# and shaders (`.shader`, `.hlsl`, `.cginc`, `.compute`, `.glsl`) open in the Reader on click. JSON (`.json`, `.asmdef`, `.asmref`, `.inputactions`), XML (`.uxml`, `.csproj`), YAML (Unity `.asset`, `.prefab`, `.unity`, `.mat`, `.meta`…), USS/CSS, Markdown, JavaScript/TypeScript (with JSX/TSX), HTML, Python, PowerShell, Batch, INI, text, and more languages (Rust, Go, C/C++, Java, Kotlin, Swift, Dart, Zig, Lua, GDScript, SQL, TOML, Protocol Buffers, GraphQL) open in it through the **Reader / Source** switch above the tab; Orca's editor stays their default. Declarations, inheritors, hints and quick info work in C# only; other files get colors, find, folding by braces or indentation, guides and the chat card.
- **Reading.** Files open in the Reader: C# colored as in VS Code (Shiki, the same grammars and themes) or Rider, line numbers, Orca's editor font. Interfaces, structs and enums get their own colors, as in Visual Studio: the kind of a type comes from the project's declarations and a list of Unity and .NET types. Edit right in the Reader (see below); the **Source** switch above the tab gives Orca's full editor.
- **Header and status bar.** Icon buttons for find in project, go to, structure, text size, color theme and a keyboard shortcuts card. The status bar shows the Git branch, the class and member around the cursor, line and column (with the selection length), line count, line endings and encoding.
- **Symbol icons as in Rider.** Colored icons for classes, interfaces, structs, enums, methods, properties and fields, with a lock for private and protected members, in Structure, Go to and quick info.
- **In-file navigation.** **Ctrl+F** finds in the file. Clicking a name highlights all its mentions. **Ctrl+F12** shows the file's structure. **F12** goes to the declaration, in this file or any script of the project. **Ctrl+click** does the same for a class or method, and lists the usages of a field or property. **Ctrl+G** goes to a line. **Alt+←** goes back.
- **Project navigation.** **Shift twice** or **Ctrl+N** goes to a type, member or file (capitals match word starts: `PlCo` → `PlayerController`; `Player:40` opens at a line), **Ctrl+Shift+N** to a file, **Ctrl+E** to a recent file. **Ctrl+Shift+F** finds text in all scripts, grouped by file, with colored lines. Matched letters are highlighted in every list.
- **Back, forward and recent places.** **Alt+←** and **Alt+→** go through the places you jumped from and to, across files. **Alt+E** lists recent places with their code, also those where you only edited.
- **Peek.** **Alt+F12** shows the whole declaration of the name at the cursor in a window over the code. **←** / **→** switch between several declarations, **Enter** opens the file, **Esc** closes.
- **Smart selection.** **Shift+Alt+→** selects the next larger piece: a word, a call, an argument, what brackets hold, the line, the member, the type. **Shift+Alt+←** goes back.
- **Inheritors and implementations.** Gutter icons: **↑** the type inherits or implements a project type, the member overrides or implements one; **↓** the type has inheritors, the member has overrides; **↕** both. Click to go there. **Ctrl+Alt+B** lists inheritors and implementations of the name at the cursor.
- **Hints above code**, as in Rider: how often a name appears in the scripts (click for a list by file, also **Shift+F12** / **Alt+F7**), "Unity message" for Awake, Update, OnGUI and others, who changed the member last (git blame).
- **Usages of any name.** **Ctrl+click** on a field or property, or on any name at its declaration, lists where it is used; **Shift+F12** / **Alt+F7** do it for any name at the cursor. A private member is looked up only in its own file; other names are matched by text in all scripts, so a same-named member of another class shows up too.
- **Folding and overview.** Fold arrows appear when the pointer is over the gutter and fold classes, members, `#region`, `using` and `///` comments (`using` starts folded). **Ctrl+Shift+−** / **=** folds or unfolds all. Headers of the class and member you are reading stick to the top. Indent guides, the matching bracket, and Git changes, find results and the current member on the scrollbar. Hovering a name shows its signature and `/// <summary>`. Clicking a Git mark in the gutter shows what the change replaced.
- **Add to chat.** Select code and a button appears next to it (or press **Ctrl+L**). Repeat to collect several fragments, from different files too; hover a fragment to see its code. **Checkpoint first** keeps every file as it is before the message goes (see Review below); without a checkpoint nothing is sent. Pick an Orca chat, or "New … chat" to start one in this project, add a question and press **Ctrl+Enter**: the agent gets one message with all fragments, each with `path:lines`.

- **Editing in place.** Click and type, as in any editor: Enter keeps the indent (opens a block between braces, goes one step deeper after `if (…)` or `for (…)` without braces and back after its statement), brackets and quotes close by themselves (a typed `)` steps over the one there, Backspace in an empty pair removes both, typing one over a selection wraps it), Tab / Shift+Tab indent the selected lines, Backspace in the indentation removes a whole step, Ctrl+Backspace / Ctrl+Delete remove a word, Ctrl+D duplicates, Ctrl+X without a selection cuts the line. Arrows, Home/End, Page Up/Down and Ctrl+arrows move the caret, with Shift they select. The tab becomes unsaved and **Ctrl+S** saves as usual; **Ctrl+Z** / **Ctrl+Y** undo and redo.
- **Review changes.** The changes button in the header (with a count) shows the file against the last commit: removed lines in red between the current ones, added and changed lines tinted. **F7** / **Shift+F7** step through changes, **Revert** puts one change back. Unsaved edits count too.
- **Unity errors.** The plugin reads Unity's `Editor.log` (the last compilation and exceptions with a stack frame in the project). Errors and warnings appear at the end of their lines and on the scrollbar, the header button and the status bar count them and open a list of all problems in the project. Click a line message for the full text, **Copy** or **Ask agent to fix**, which puts the code around it in the chat card with the error.
- **Where a script is used.** Above a MonoBehaviour or ScriptableObject class a hint shows the prefabs, scenes and assets that reference it ("2 prefabs · 1 scene"), found by the GUID in its `.meta`. Click it for the list.

### Code decorations

- **Colored bracket pairs.** Each nesting level of `( [ {` has its own color (three colors, as in VS Code); brackets in strings and comments are left alone.
- **Color swatches.** A small square before color values: `new Color(1f, 0.5f, 0)`, `new Color32(…)`, `Color.red`, `"#FF8800"` in strings, CSS / USS `#fff` and `rgb()`, Unity YAML `{r: 1, g: 0.5, b: 0, a: 1}`. Click the square to copy its hex.

Each has a setting: **Colored bracket pairs**, **Color swatches**.

### Unity in the Scripts panel

- **Editor controls.** When Unity has the project open (Unity 6 with the Pipeline package; the Unity CLI must be installed), a row under the project name in the **Scripts** panel shows whether Unity is ready, compiling or playing, with **Play / Stop**, **Pause** and **Recompile**. The Reader's header has the same buttons. The Unity project may sit in a folder inside the opened one.
- **Errors · N.** A filter next to **All** and **Changed** appears when Unity reports compile errors (from `Editor.log`, even without the CLI). It lists them grouped by script; click one to open it at the line. **Ask agent to fix** sends all errors with their places to the chosen chat.
- **Console.** The **Console** filter shows Unity's console (errors, errors and warnings, or everything), repeats folded, newest first; click an entry with a script location to open it there. **Clear** empties Unity's console.
- **Status bar.** Orca's status bar shows **Unity · Ready / Playing / Paused / Compiling… / Errors** while Unity has an Orca project open; a click plays or stops. The command palette has **Unity: Play / Stop**, **Unity: Pause / Resume** and **Unity: Recompile scripts**.

### Git in the Scripts panel

The **Git** tab next to **All** / **Changed** (with the number of changed files) opens the Git view. It works in the project's repository or in one inside the opened folder (a picker appears when there are several).

- **Branch and sync.** The branch with commits ahead / behind its remote branch, and **Fetch**, **Pull** (fast-forward only, so it never creates a merge commit; when both sides moved on it says so) and **Push** (sets the upstream the first time).
- **Changes.** Files split into **Staged** and **Changes**. Click a file to see its diff under the list, then **Stage** / **Unstage**, **Discard** or **Open**. **Stage all**, **Unstage all**, **Discard all**. Discarding asks first: unstaged edits go back, new files are deleted.
- **Commit.** A message box (**Ctrl+Enter** commits) and **Commit · N** for the staged files, or **Commit all · N** when nothing is staged.
- **Review.** All files that differ from the last commit or from a checkpoint, new and deleted ones too, one after another: **Keep, next**, **Undo this change** for one place, **Restore file**, or **Restore all not kept**. A kept file comes back to the list when it changes again.
- **Checkpoints.** **Checkpoint** keeps every file of the repository as it is now: make one before an agent starts, then review what changed since and restore what you do not want. Restoring asks first and makes an automatic checkpoint, so it can be taken back too. Your branch, staged files and stash are not touched, and a normal `git push` does not send checkpoints. Files in `.gitignore` and new files over 20 MB are left out. The newest 30 of yours and 10 automatic ones are kept, separately for each worktree.
- **History.** The latest commits (50 at a time, **Older commits** for more) with author, time and branches. Expand a commit for its files; click a file for its diff in that commit.

Nothing in the Git view runs by itself: only buttons (and **Checkpoint first** when you check it) write to the repository. Merges, rebases, conflicts, branches and stash stay in a terminal or Orca.

### Editing helpers

- **Replace.** **Ctrl+H** in the Reader: replace one by one (Enter) or all in the file. In the Scripts panel, a text search gets a **Replace with** field and **Replace all**, which rewrites the matching scripts on disk after a confirmation.
- **Rename.** Save your changes and press **F2** or **Shift+F6**. Review the old and new names in context. What the name can mean starts checked: a local variable or parameter in its method, a private member in its file, any other name in the whole project. Uncheck unrelated matches individually, or use **All**. With the type declaration selected, the matching script and its `.meta` are renamed too, unless you uncheck it. Scripts that are not UTF-8 are left alone, and the window lists the ones that may hold the name. For eligible fields, opt into `FormerlySerializedAs`. The worker checks for edits since preview, checks destination names and attempts rollback on failure. **Alt+Enter → Undo rename** restores the latest rename in the current worker session if the affected files still match.
- **Quick Actions.** **Alt+Enter** or the lightning button opens actions for the current field, method, name or selection. Add a serialization attribute, change field visibility, start an XML summary, wrap selected lines in try/catch, or prepare a chat question. **Edit AI actions…** changes the list of questions: one per line, `Title = request`, with `{name}`, `{file}` and `{lines}` filled in. Review the fragments and send manually.
- **Postfix templates.** At the start of a C# statement, type a simple expression and a suffix, then press **Tab** or **Enter**. Try `player.null`, `enemies.foreach`, `GetPlayer().var`, `health.logv`, `.notnull`, `.if`, `.not`, `.return` and `.log`. The expression must end at the caret.
- **Local History.** **Alt+Enter → Local History** compares snapshots with each other or the editor. Restore a change or an entire version to the editor, then **Ctrl+S** to save. Named checkpoints capture the version on disk. The worker watches up to 100 recently opened C# paths while active. Rapid saves can coalesce. Each path keeps up to 20 versions within 500 KB of local plugin storage, including named checkpoints. Larger versions are skipped. All files together take up to 2 MB: the oldest versions make room for new ones, named checkpoints last. Disable recording in **Local History** settings or clear the current file's history in the dialog.
- **Inspector and Unity Events.** Click a hint above a field or method for asset names, objects and YAML locations. Hints use saved, direct single-line field values and persistent events targeting a component in the same asset. A field that points to another asset shows that asset's name. Inherited overrides, runtime listeners, overloaded method resolution and binary assets are outside this scope. Long values are shortened. Large result sets show an ellipsis.
- **Autocomplete.** While typing code (not comments or strings), or on **Ctrl+Space**: words of the file, the project's types, common Unity API names and C# keywords. After `void ` it offers Unity messages and writes the whole method with its parameters (`OnTriggerEnter(Collider other) { }`).
- **Code templates**, as in Rider: type `for`, `forr`, `foreach`, `while`, `do`, `if`, `else`, `elif`, `switch`, `try`, `tryf`, `using`, `lock`, `log`, `prop`, `propg`, `ctor`, `sfield`, `coroutine`, `class`, `struct`, `interface` or `enum` at the start of a line and press **Enter** or **Tab** to get the whole construct. **Tab** (or Enter) goes to the next part to fill in, **Esc** stops. A nested `for` takes `j`, `k`…
- **Ctrl+/** comments or uncomments lines, **Alt+↑ / Alt+↓** move them, **F11** sets a bookmark and **Shift+F11** goes to the next one (also **Ctrl+Alt+K / L**); bookmarks stay per file.

## Installation

Needs Orca 1.4.257 or newer (tested on 1.4.316), and Git on PATH for the changes filter.

Install it from Orca's plugin directory (Settings → Plugins, search for **Mini IDE**), or from the command line:

```sh
orca plugin install gritsenkoandrey/orca-mini-ide
```

Orca shows the access the plugin asks for and asks you to confirm: the plugin runs its own code in a separate Node.js process, reads the project list, opens files in the editor, and runs `git`, `rg`, the `orca` CLI and the Unity CLI. Unity features need the Unity CLI (`unity` on PATH) and Unity 6 with the Pipeline package.

For development, load the repository folder instead: `orca plugin dev load <repository path>` (and `orca plugin dev unload <repository path>` to remove it).

## Settings

Settings → Plugins → Mini IDE:

| Setting | Default | What it does |
|---|---|---|
| Show: C# scripts, Shaders, UI Toolkit, Data and settings, Unity assets, Web and scripting, More languages, Text and docs | C# only | Checkboxes: which file types appear in the tree and in search. Each group lists its extensions (Shaders: `.shader`, `.hlsl`, `.cginc`, `.compute`…). |
| Extra extensions | empty | Comma-separated extensions added to the checked groups, such as `.lua, .proto`. |
| Excluded folders | `.git, Library, Temp, Logs, obj, bin, Build, Builds, node_modules` | Folder names skipped at any depth. |
| Reader color theme | Match Orca | Rider Dark, Visual Studio Dark and Light, VS Code Dark+/Light+, One Dark Pro, GitHub Dark/Light, Monokai. Also switchable in the Reader's header. |
| Reader font size | 0 | 0 uses the Orca editor's size. Also changes in the Reader: zoom buttons, Ctrl+wheel, Ctrl+= / Ctrl+−, Ctrl+0 resets. |
| Hints above classes and methods | On | Usages, author, Unity messages. |

Changes apply at once, without a reload.

## Limitations

- **Orca's active tab is unknown.** Orca 1.4.316 (Host API 1.10) does not tell plugins the open tab, so "reveal in tree" shows the file last opened *from the panel*, not the current tab. When Orca adds this, the button switches to the active tab by itself. Details: `docs/Orca-API-research.md`.
- **Live updates** watch the scripts and Git repository of projects opened in the panel or the Reader (up to six at once). Changes from an agent, Unity or another editor show up in about half a second. The ↻ button stays just in case.
- **Saved files only.** Search and the filter see files on disk; unsaved edits appear once saved.
- **Tree scrolling** is not available to plugins: after "reveal in tree" the selected file may be off screen.
- **Deleted files** show as inactive with a delete icon; the tree has no strikethrough.
- **Local projects only.** Projects on SSH and remote hosts are not supported.
- A folder with its own `.git` inside the project comes from Git as a whole and does not appear in Changed.
- **Orca does not tell the Reader its file path:** the plugin finds the file by its content. If the project has two identical files, the one opened from the panel lately wins; for a file outside known projects, chat messages get line numbers only.
- **Usages are counted in the text:** same-named methods of different classes (such as `Init`) add up, and comments and strings count too.
- **Go to declaration works by name, without a compiler.** It does not tell overloads or same-named members of different classes apart (it shows a list then) and does not know Unity and .NET types.
- **Inheritors come from `class A : B, IC` in the text**, by simple name: same-named types from different namespaces mix, and Unity and .NET types (MonoBehaviour) are not included. An override is recognized by `override`, an interface implementation by a member of the same name.
- **Editing is basic.** One caret, no input methods for CJK; for those use **Source**. If the file changes outside within a quarter second of typing, the outside change wins. The edited line is recolored on its own while you type (a multi-line comment may look wrong for a moment).
- **Unity errors come from `Editor.log`** of the Unity editor that last wrote it, and only when its project is the opened folder or a folder inside it. They update within about three seconds of Unity writing the log (an open Reader checks the log size), not as you type.
- **Rename and autocomplete work by text.** Same-named members can appear together. Check the selection before applying. Rename skips strings (including interpolations) and leaves UnityEvent names in assets unchanged. Update bindings in Unity. Save other editors before applying because the preview checks disk contents. Keep Git backups for project-wide edits.
- **Checkpoints need Git** and store files as Git does: with `autocrlf` or `text=auto`, a restored file gets your usual line endings. Tools that show all refs (`git log --all`) list checkpoints as commits by "Mini IDE".
- **Unity controls** need the Unity CLI and the Pipeline package in the project (`unity pipeline install`); in Safe Mode (compile errors at startup) Unity cannot be reached.
- **Large Unity YAML files** (scenes, big prefabs) open, but above 1,500 lines they show uncolored first; very large scenes are slow to show.
- Files over 4 MB are skipped by text search. The tree shows up to 20,000 scripts.
- Orca may take some shortcuts before the Reader sees them (it opens a terminal on Ctrl+T, for example). Every action also has a button or another shortcut.

## Development

There is no build step: Orca transpiles `.ts`/`.tsx` when it loads them.

```sh
npm install                 # at the repository root: TypeScript and Node types for checking
npm run typecheck           # tsc -p plugin
npm test                    # orca plugin test .
orca plugin check .         # renders the panel with the scenarios in src/panel.check.ts
orca plugin dev reload      # picks up edits in the loaded plugin
npm run vendor              # rebuilds editor/vendor/shiki.js (tools/shiki-entry.mjs)
```

| File | Contents |
|---|---|
| `src/panel.tsx` | The panel: state (atoms), tree, filter, search, reveal in tree. |
| `src/panel-unity.tsx` | The panel's Unity row, Errors and Console views. |
| `src/panel-git.tsx`, `src/lib/gitops.ts` | The Git view: status, staging, commit, pull / push, history. |
| `src/panel-review.tsx`, `src/lib/checkpoints.ts` | The review and checkpoints, on a copy of the Git index. |
| `src/panel-newscript.tsx`, `src/lib/newscript.ts` | The new script form and templates. |
| `src/worker.ts` | The worker: handlers for panel and Reader requests, project watching. |
| `src/protocol.ts` | Request and event types between panel, Reader and worker. |
| `editor/main.ts` | The Reader page: rendering, header, status bar, chat bar. |
| `editor/navigate.ts` | Reader navigation: find, go to, usages, hierarchy, folding, sticky headers, scrollbar marks. |
| `editor/smartselect.ts`, `src/lib/trail.ts` | Smart selection; back, forward and recent places. |
| `editor/icons.ts`, `themes.ts` | SVG and symbol icons; color themes. |
| `src/lib/paths.ts` | Paths: `/`, keeping inside the project root (links, junctions). |
| `src/lib/exec.ts` | Runs `git` and `orca` by absolute path from PATH, without a shell. |
| `src/lib/walk.ts` | Walking the project. |
| `src/lib/git.ts`, `changes.ts` | `git status`, parsing, change letters. |
| `src/lib/search.ts` | Text search. |
| `src/lib/open.ts` | Opening at a line with `orca file open --line`. |
| `src/lib/csharp.ts`, `typekinds.ts`, `hierarchy.ts` | C# outline, type kinds and inheritance, read from text. |
| `src/lib/languages.ts` | Reader languages: extensions, grammars, icons, guessing from text. |
| `src/lib/agents.ts`, `snippet.ts` | Orca chats through the CLI; chat messages. |
| `src/lib/tree.ts`, `filter.ts` | Building the tree and name search (used by the panel). |

On Windows the worker's working folder is Orca's install folder, which holds `Orca.exe`, and `ELECTRON_RUN_AS_NODE` is set in its environment. So programs are looked up on PATH only and started without that variable (`src/lib/exec.ts`).

A test project for manual checks: `node tools/make-fixture.mjs` at the repository root creates `../mini-ide-fixture` with every kind of change.

## License

MIT, see [LICENSE](LICENSE).
