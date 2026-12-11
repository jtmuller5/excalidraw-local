# Excalidraw Local

A Mac app for drawings kept as plain files: every `.excalidraw` file under `~/Excalidraw`,
with real folders as folders. Agents can drop drawings, Mermaid (`.mmd`) and HTML pages into
that folder, and the app shows them as they are written.

Also in the app: a chat about the open drawing, split view (drag a file to the canvas's
edge), shapes nested inside other shapes, your own keys for the drawing tools, and Live
drawing, which draws a diagram as you describe a system out loud.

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
- **Layout** lays the drawing out by its arrows, top down or left to right. Each shape moves
  with everything inside it. ⌘Z undoes it.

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
