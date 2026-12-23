# Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React components] -->|operations| R[Replica]
    R --> E[Formula engine]
    E -->|values| UI
    R <--> S[Session]
  end
  S <-->|WebSocket| A[Server]
  S -.->|no server| L[(localStorage)]
  A --> Room[Room: ordering]
  A --> DB[(SQLite: log and snapshots)]
```

## Layout

| Folder | Role |
| --- | --- |
| `shared/` | Document model, operations, formula engine. No browser or Node APIs, so client, server and tests run the same code. |
| `server/` | HTTP, WebSocket and SQLite storage |
| `src/lib/` | Connection, storage, templates, and pure functions that turn user actions into operations |
| `src/components/` | React interface |
| `tests/` | Unit, integration and randomised tests |

## Components

```
App
├─ Home                 templates and recent files
└─ Editor               opens a Session
   └─ Workbook          selection, draft, keyboard, clipboard
      ├─ Toolbar        formatting
      ├─ FormulaInput   formula bar, suggestions, argument hints
      ├─ Grid           draws only the visible cells
      │  ├─ Cell        memoised on plain values
      │  ├─ FormulaInput   the same component, inside a cell
      │  └─ ChartCard ─ ChartView
      ├─ FindBar
      └─ SheetTabs
```

## State

State is split by who needs it:

- **Document state** lives in a `Replica`, outside React. `useSyncExternalStore` re-renders the workbook when its version changes. There is no state library, because the document already has one way in: operations.
- **Interface state** (selection, open draft, menus) is ordinary `useState` in `Workbook`.
- **Presence** (cursors and names) is sent separately and never saved.

## Collaboration

A client's view has three layers:

```
view = confirmed document + batch in flight + queued edits
```

Local edits show immediately. Only one batch is in flight at a time, and later edits queue behind it. When someone else's change arrives, it goes into the confirmed document, pending edits are transformed past it, and the view is rebuilt.

`transform(op, over)` handles the case that causes real damage: you edit A5 while someone inserts a row above it, so your edit has to land in A6. Two edits to the same cell need no transform. The one the server orders last wins, for everyone.

**Why not a CRDT?** A server is needed for storage and sharing anyway. A central order keeps the data model plain and row moves easy to reason about. The cost is that two people can't sync without the server.

**Undo** stores the inverse of each of your own operations and transforms it as others edit. Deleting a row also stores the formulas it broke, so undo restores them exactly.

**Repeats are harmless.** Each batch has an id, so one that is sent again after a dropped connection is recognised and not applied twice.

## Formula engine

`text -> lexer -> Pratt parser -> syntax tree -> evaluator`

- **Recalculation** follows dependency edges from the changed cells, then evaluates in dependency order with Kahn's algorithm. Whatever can't be ordered is a loop, or depends on one, and shows `#CIRC!`. The process is iterative, so a chain of 10,000 cells doesn't overflow the stack.
- **Ranges are single nodes.** `SUM(A1:A10000)` adds one edge instead of 10,000.
- **Reference rewriting** works on tokens and their positions, so inserting a row changes the references but keeps the user's spacing and capitals.

## Storage

Each accepted batch is written to a SQLite log before anyone is told about it. A full snapshot is saved every 200 batches and when the last person leaves. Opening a file loads the snapshot and replays the log after it, so a server crash doesn't lose acknowledged edits.

## Rendering

The grid draws only the cells in view plus a small margin. Column positions are running totals, so finding the column under the pointer is a binary search. Gridlines are CSS, so empty cells cost nothing.

## Safety

- Every operation from the network is checked by `shared/validate.ts`: types, bounds, sizes and colour formats.
- File ids are 96 random bits.
- Formulas are interpreted, never passed to `eval`.
- Wildcard matching in `COUNTIF` and similar avoids regular expressions, so a hostile pattern can't freeze the page.
