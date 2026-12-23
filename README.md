# Cellar

A Google Sheets clone you can edit with other people at the same time. The formula engine, the live collaboration, the grid and the charts are all written from scratch. The only runtime dependencies are React and `ws`.

![Two people editing a sales report](docs/collaboration.png)

## Run it

Needs Node 22.18 or newer.

```bash
npm install
npm run build
npm start        # http://localhost:8787
```

To see collaboration, create a **Sales report**, press **Share**, and open the link in a second window. For development, `npm run dev` starts the server and a hot-reloading client on http://localhost:5173.

## What it does

- **97 functions**, including `XLOOKUP`, `SUMIFS`, `PMT` and in-cell `SPARKLINE`, with suggestions and argument hints as you type
- **Click or drag cells to build a formula**, across sheets too
- **Live editing** with named cursors, and undo that only reverses your own changes
- **Works through disconnects.** Keep typing in the open tab, and edits merge when the server returns
- **Column, line, area and pie charts** that update with the data
- **Fill handle** that continues numbers, dates, labels and formulas
- **Everyday tools:** sort, find and replace, formatting, multiple sheets, CSV import and export
- **Phone layout** with touch selection and editing

| Budget | Phone |
| --- | --- |
| ![Monthly budget](docs/budget.png) | <img src="docs/phone.png" width="240" alt="Cellar on a phone"> |

## How it works

[ARCHITECTURE.md](ARCHITECTURE.md) covers the component structure, state management and the reasons behind the design. In short:

1. Every change is a small **operation**, such as "set these cells" or "insert 2 rows at 5".
2. The client applies it at once, then sends it to the server.
3. The server puts all operations in **one order**, adjusting late ones for rows and columns that moved meanwhile.
4. Each client recalculates **only the formulas the change can reach**.

## Tests

```bash
npm test
```

The key test starts three simulated users who make random edits, inserts, deletes, renames and undos over a delayed network. It repeats this for 150 seeds, and each time every copy must match the server exactly. The other tests cover the formula engine, undo, the server (including recovery after a crash), clipboard commands and templates.

## Hosting

- **With collaboration:** `docker build -t cellar . && docker run -p 8787:8787 -v cellar:/data cellar`, or any Node host with a persistent disk. `PORT` and `DB_PATH` are configurable.
- **Static demo:** `dist/` also works on GitHub Pages. With no server, files are saved in the browser and sharing is off.

## Limits

- There are no accounts. Anyone with a file's link can edit it, and links are random and unguessable.
- Merged cells, frozen rows, filters and pivot tables are not built.
- One server process handles each file, so running several servers would need files routed between them.
- A sheet holds up to 20,000 rows and 702 columns.

## AI disclosure

This project was built with an AI coding assistant, **Claude (Anthropic)**, which wrote the code, tests and documentation. No code, assets or branding were copied from Google Sheets or any other product.

## License

[MIT](LICENSE)
