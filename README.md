# Excalidraw Local

A Mac app for drawings kept as plain files: every `.excalidraw` file under `~/Excalidraw`,
with real folders as folders. Agents can drop drawings, Mermaid (`.mmd`) and HTML pages into
that folder, and the app shows them as they are written.

Also in the app: tabs, a chat about the open drawing, split view (drag a file to the
canvas's edge), shapes nested inside other shapes, your own keys for the drawing tools, and
Live drawing, which draws a diagram as you describe a system out loud.

## Schemas and search

A folder can have a schema: the kinds of thing its drawings show (Resource, Service, DAO…),
in order, each with a colour, and some marked "to the side" (outside services and the like).
It lives in the folder's `.schema.json` and applies to every drawing in the folder and below,
until a deeper folder has its own. Right-click a folder for Add/Edit Schema, or the empty
part of the tree for the schema every drawing uses.

Tag a shape with a type and a name (a class name, a flag) under Properties; agents write
them as `customData.schemaType` (the type's id) and `customData.schemaName`. The search box
above the tree finds tagged things by name and type across every drawing, and opens a match
with it selected.

## Code links

A shape or arrow can say where the thing it stands for is defined: `customData.data.source`,
a file path with an optional `:line`, or a web address. Set it in the Properties tab, or
have an agent write it.

- ⌘/Ctrl+click a shape, or a label laid over one, to open its file in VS Code Insiders.
- Hold ⌘/Ctrl to outline every shape that has a link. The one under the pointer is what a
  click opens.

## Trace, arrows and layout

The Properties tab has tools for the whole drawing:

- **Trace** follows the arrows from the selection: Callers (what leads to it), Callees (where
  it goes) or Both. Everything else fades, and the arrows turn blue coming in and red going
  out. Every layer shows while a trace is on. Focus shows only the Starters (shapes arrows
  only leave) or the Leaves (shapes arrows only reach). The fading is never saved.
- **Arrows** redraws every arrow between two shapes as an elbow or a straight line.
- **Layout** lays the drawing out. Bands (with a schema) gives each type a band, in schema
  order, with shapes grouped by the folder their code is in and side types in a column to
  the right. Top down and Left to right lay it out by its arrows, one step per row or
  column. Each shape moves with everything inside it, and ⌘Z undoes it.
- **Flatten**, while a trace is on, opens the traced call chain as its own drawing: one row
  per step, a class at every step one of its methods is on, holding only those methods.
- **Regenerate** redraws a code diagram from its code, when the diagram skill's
  `kinds/code-diagram/regenerate.py` exists.

Elbow arrows route along the gaps between boxes, and an arrow into a method row arrives at
the row's side.

## Merging drawings

With two or more drawings open, **Merge** in the tab strip combines them into one. A thing
in several of them (same type and name) is drawn once, with the rows the others add; an
arrow found twice is drawn once. Highlight fades what one drawing did not add. A merge is
temporary until you Save it, which puts it beside the drawings it came from; an unsaved
merge is deleted when its tab closes. Flattened traces work the same way.

## For agents: the MCP server

`npm run build` also builds an MCP server at `out/mcp/server.mjs`. It works on the drawings
folder directly, whether or not the app is running:

```bash
claude mcp add -s user excalidraw-local -- node "$PWD/out/mcp/server.mjs"
```

Its tools: `list_folders`, `get_schema`, `set_schema`, `remove_schema`, `create_folder`,
`search_drawings` (by name and type, optionally ranking the things most drawings share),
`list_drawings`, `describe_drawing` and `open_drawing`. Set `EXCALIDRAW_ROOT` to point it at
another folder.

## Links to drawings

`excalidraw-local://open?path=<path under ~/Excalidraw, URL-encoded>` opens that drawing,
launching the app if needed. Right-click a file and choose Copy Link to get one. An agent
can open one with `open "<link>"`. Paths outside `~/Excalidraw` are refused.

## Build and install

```bash
npm install
npm run dev               # run from source
npm test                  # unit tests
npm run install:mac:adhoc # build, sign ad hoc, copy to /Applications
```

## Settings → Services

Nothing outside the app is built in. Set these once per install; they are saved in
`services.json` in the app's data folder (`~/Library/Application Support/Excalidraw Local`).

| Setting | What it is | Needed for |
|---|---|---|
| Your name | What prompts call you. Empty means "the user". | Nicer prompts |
| Live drawing model | An OpenAI-compatible chat endpoint (`http://host:port/v1`) and a model name. A small, fast model works best. | Live drawing |
| Transcriber | A websocket that takes 16 kHz PCM audio and sends OpenAI realtime transcription events. | Live drawing |
| Gus server | A Gus server's address. Adds its models to the chat, and is Live drawing's fallback. | Optional |

Models for the chat are added under Settings → Models: any OpenAI-compatible endpoint,
with its API key kept in the macOS keychain.
