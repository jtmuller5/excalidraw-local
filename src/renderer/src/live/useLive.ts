import { useCallback, useEffect, useRef, useState } from 'react'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { applyOps, describe, parseOps } from './graph'
import { listen } from './mic'
import { loadSettings } from '../settings'
import { loadServices, person } from '../services'

// Live diagramming: the user talks, a realtime transcriber writes it down, and after each
// pause a model turns what they said into changes to the drawing: a fast model (about half
// a second), or Haiku through Gus (4 to 10 seconds) when that cannot be reached. One update
// is in flight at a time; whatever they say meanwhile waits and goes in the next one.

const api = window.api
// How long the user has to be quiet before the diagram is checked against everything they said.
const REVIEW_AFTER_MS = 4000
// The conversation in the prompt, at most (fits a 32k-token model window).
const MAX_CONVERSATION_CHARS = 12_000

const reviewPrompt = (who: string, Who: string): string => `Check the diagram against the whole conversation as it reads now, and reply with the changes that make it match.
- A sentence ${who} struck out no longer counts. Undo what it changed (its "->" part says what): remove what it added, disconnect what it connected, and undo styles it set (a fill it set goes back to "none"). Keep anything a sentence that still counts also describes.
- A sentence ${who} corrected says exactly what ${who} meant. Make the diagram match the corrected words, and fix what the first version got wrong.
- Then add what the conversation describes and the diagram does not show yet: missing components, missing connections (with the verb ${who} used as the label), things in the wrong container.
- If ${who}'s standing preferences say where things go and something breaks them, move it there with place.
- Go by labels, not ids: a renamed component keeps its old id.
- Do not repeat changes that are already there, do not undo instructions that still count, and do not add back anything ${who} deleted by hand. If the diagram already matches, reply {"ops": []}.`

// The fallback when the Live drawing model cannot be reached: Haiku, through a Gus server.
const MODEL = 'gus:claude:haiku'

const rulesPrompt = (who: string, Who: string): string => `You are drawing a diagram in Excalidraw Local while ${who} talks. ${Who} explains systems out loud and gives drawing instructions ("move that under the other three", "put these inside it"), mixing the two freely. Each turn you get, as separate pieces: the whole conversation so far (each thing ${who} said and what it changed), anything ${who} deleted by hand, the diagram as it is now (every component's position, and what ${who} has selected), and then either what ${who} just said, to act on now, or a request to check the diagram against the conversation. Reply with ONLY a JSON object {"ops": [...]} listing the changes. No other text.

When acting on what ${who} just said, do what it calls for, and use the conversation to understand it: what "it" or "that service" refers to, and what ${who} described earlier. When checking, compare the diagram with everything ${who} has described and fix what is missing or wrong.

The ops:
{"op": "add", "id": "scheduler", "label": "Scheduler", "in": "heroku"}  a new component. "in" puts it inside a container; leave it out for the top level. Optional "where" and "of" place it next to others: "where": "below" | "above" | "left" | "right", "of": "id" or ["id", ...]. Optional "shape": "box" (the default), "ellipse" (a person or user), "diamond" (a decision).
{"op": "connect", "from": "checkout", "to": "payments", "label": "charges"}  an arrow. The label is a short verb or what flows; leave it out if ${who} did not say.
{"op": "place", "ids": ["db"], "where": "below", "of": ["api", "worker"]}  move components below, above, left or right of others, centred on them. Use it for any "under", "on top of", "next to", "beside", "at the bottom" or "to the left".
{"op": "arrange", "ids": ["a", "b", "c"], "as": "row"}  line components up in a row (left to right) or a "column" (top to bottom), in that order.
{"op": "move", "ids": ["cache", "queue"], "in": "api-server"}  put components inside a container, or "in": null to take them out.
{"op": "rename", "id": "scheduler", "label": "Scheduler v2"}
{"op": "remove", "id": "cache"}
{"op": "disconnect", "from": "a", "to": "b"}
{"op": "select", "ids": ["box-1", "box-2"]}  select components, so ${who} sees them highlighted and "these" means them from now on. "mode": "add" adds to what is selected, "remove" takes away; "ids": [] selects nothing.
{"op": "style", "ids": ["db"], "fill": "blue", "stroke": "red", "border": "dashed", "size": "bigger", "shape": "ellipse"}  change how components look; give only the fields ${who} asked for. Colours: black, gray, red, pink, purple, blue, teal, green, yellow, orange, or "none" for no fill. "make it blue" means the fill. "size" is "bigger" or "smaller". "border" is "solid", "dashed" or "dotted". "shape" is "box", "ellipse" or "diamond".
{"op": "nudge", "ids": ["db"], "direction": "left", "amount": "bit"}  a small move: "direction" is left, right, up or down; "amount" is "bit", or "lot" for "a lot" or "much further".
{"op": "undo"}  take back your last change, for "undo that", "go back", "no, put it back". Put it first, before any other ops.

How to read ${who}:
- A drawing instruction ("move", "put", "place", "make", "line up", "connect", "get rid of") always gets carried out. Never answer an instruction with no ops.
- "Select ...", "highlight ...", "grab ..." and "focus on ..." are select ops. After selecting, "this", "these", "it", "them" and "that one" mean what is selected now. With nothing selected, they mean the last components talked about.
- Describing which components ${who} means can use any detail you can see: names, positions ("the three at the top", "the one on the left"), what they are inside, colours.
- Positions: y grows downwards, so "below" or "underneath" means a larger y. "At the top" and "at the bottom" are about the whole diagram.
- Refer to things already in the diagram by their ids. A new id is the name in lowercase with dashes. Components with an empty label are boxes ${who} drew by hand: refer to them by where they are ("the box on the left").
- Labels are one to four words, in ${who}'s own terms. When ${who} does not name a box ("three boxes"), use short neutral names like "Box 1".
- Put a component inside another only when it runs on it, is hosted by it or is part of it (a process on a machine, a service on a platform, a table in a database). Something another component uses, calls, reads, writes, caches in or stores in is a separate component joined by an arrow.
- The words come from speech recognition and are sometimes misheard ("Posters" or "Postgers" for Postgres, "Riddies" for Redis). When a name sounds like a component already in the diagram, it is that component: change it, never add a near-duplicate.
- "X does not run on A, it runs on B" means move the existing X into B, adding B first if it is new.
- When ${who} corrects an earlier sentence, change the diagram to match. Rename only when ${who} gives something a new name.
- ${Who} may move or edit things by hand between updates. The diagram you are given is the truth.
- Something ${who} deleted by hand stays out until ${who} talks about it again. Once ${who} mentions it in a sentence after the deletion, draw it again. If ${who} deleted everything, ${who} is starting over: draw what ${who} describes from then on, using the earlier conversation only to understand ${who}.
- Reply {"ops": []} only when ${who} is thinking out loud or stopped mid-sentence and nothing ${who} said can be drawn yet.

Examples:
"Select the three boxes at the top" -> {"ops": [{"op": "select", "ids": ["box-1", "box-2", "box-3"]}]}
"Make them green and move them a bit to the right" with those selected -> {"ops": [{"op": "style", "ids": ["box-1", "box-2", "box-3"], "fill": "green"}, {"op": "nudge", "ids": ["box-1", "box-2", "box-3"], "direction": "right", "amount": "bit"}]}
"Move the bigger box underneath the other three" -> {"ops": [{"op": "place", "ids": ["big-box"], "where": "below", "of": ["box-1", "box-2", "box-3"]}]}
"Put these inside it" with box-1 and box-2 selected and box-3 just talked about -> {"ops": [{"op": "move", "ids": ["box-1", "box-2"], "in": "box-3"}]}
"And a database at the bottom that the API writes to" -> {"ops": [{"op": "add", "id": "database", "label": "Database", "where": "below", "of": ["api"]}, {"op": "connect", "from": "api", "to": "database", "label": "writes"}]}`

/** One thing said (or null for a check), what it changed, and the user's edits to it. */
export type Entry = {
  said: string | null
  result: string
  /** What the transcriber heard, when the user has corrected it. */
  heard?: string
  /** The user struck it out: it no longer counts. */
  struck?: boolean
}

export type LiveState = {
  /** The session so far, oldest first. */
  transcript: Entry[]
  on: boolean
  /** The words of the sentence still being said. */
  partial: string
  /** Sentences said and not yet drawn. */
  waiting: string[]
  /** What the model is working on now, if anything. */
  drawing: string | null
  /** The model is checking the diagram against the whole conversation. */
  checking: boolean
  /** The last thing done, or the last error. */
  last: { text: string; error: boolean } | null
}

type Props = {
  title: string
  /** Select these components in the drawing, so the user sees what the next instruction is about. */
  select(ids: string[]): void
  /** The ids the user has selected in the drawing. */
  selected(): readonly string[]
  /** Every element of the drawing, shown or held back. */
  all(): readonly ExcalidrawElement[]
  replace(elements: readonly ExcalidrawElement[]): void
}

export function useLive({ title, select, selected, all, replace }: Props) {
  const [state, setState] = useState<LiveState>({ transcript: [], on: false, partial: '', waiting: [], drawing: null, checking: false, last: null })
  const stop = useRef<(() => void) | null>(null)
  const queue = useRef<string[]>([])
  const turn = useRef<{ id: string; text: string; reply: string } | null>(null)
  // One Gus chat per live session, so the model remembers what was said earlier.
  const thread = useRef('')
  const props = useRef({ title, select, selected, all, replace })
  props.current = { title, select, selected, all, replace }
  // The drawing before each live change, newest last, for "undo that".
  const before = useRef<(readonly ExcalidrawElement[])[]>([])

  // The whole session, oldest first: each thing the user said (or a check against it) and what
  // it changed. The model gets all of it every turn, so a command can lean on a description
  // from minutes ago, and a check can find anything described but never drawn.
  const log = useRef<Entry[]>([])
  // Components Live drew, and those Live itself removed: any other that has gone, the user deleted by hand.
  const drawn = useRef(new Set<string>())
  const liveRemoved = useRef(new Set<string>())
  // When each hand deletion was first noticed, as the number of sentences said by then.
  const removedAt = useRef(new Map<string, number>())
  const reviewTimer = useRef<number | undefined>(undefined)
  const reviewWanted = useRef(false)
  const reviewedAt = useRef(0)
  const pumpRef = useRef<() => void>(() => undefined)

  const spokenSinceReview = (): boolean => log.current.slice(reviewedAt.current).some((e) => e.said !== null)

  /** Ask for a check against the conversation once the user has been quiet a while. */
  const scheduleReview = useCallback(() => {
    window.clearTimeout(reviewTimer.current)
    reviewTimer.current = window.setTimeout(() => {
      if (turn.current || queue.current.length || !spokenSinceReview()) return
      reviewWanted.current = true
      pumpRef.current()
    }, REVIEW_AFTER_MS)
  }, [])

  /** Apply a model's answer, log it, then start on whatever they said meanwhile. `said` is null for a check. */
  const finish = useCallback(
    (said: string | null, reply: string | null, error: string | null) => {
      turn.current = null
      let last: LiveState['last']
      let result = 'no change'
      if (error) last = { text: error, error: true }
      else {
        try {
          let ops = parseOps(reply ?? '')
          console.info('live:', said === null ? 'check' : `heard ${JSON.stringify(said)}`, 'ops', JSON.stringify(ops))
          const { all, replace, select, selected } = props.current
          const undos = ops.filter((op) => op.op === 'undo').length
          ops = ops.filter((op) => op.op !== 'undo')
          let undone = 0
          for (let i = 0; i < undos && before.current.length; i++) {
            replace(before.current.pop()!)
            undone++
          }
          if (ops.length) {
            const was = all()
            const { elements, summary, selection, added, removed } = applyOps(was, ops, selected())
            before.current = [...before.current.slice(-19), was]
            replace(elements)
            if (selection) select(selection)
            added.forEach((id) => drawn.current.add(id))
            removed.forEach((id) => liveRemoved.current.add(id))
            result = [undone && 'undid the last change', summary].filter(Boolean).join(', ') || 'no change'
            last = { text: said === null ? `Checked against the conversation: ${result}` : result, error: false }
          } else if (undone) {
            result = 'undid the last change'
            last = { text: 'Undid the last change', error: false }
          } else if (undos) last = { text: 'Nothing to undo', error: false }
          else if (said === null) last = { text: 'The diagram matches the conversation', error: false }
          else last = { text: `No change for: “${said.length > 80 ? said.slice(0, 80) + '…' : said}”`, error: false }
        } catch (e) {
          last = { text: e instanceof Error ? e.message : String(e), error: true }
        }
      }
      log.current.push({ said, result })
      const transcript = [...log.current]
      api.liveLog({ at: new Date().toISOString(), title: props.current.title, said, reply, error, result, shown: last?.text ?? null })
      setState((s) => ({ ...s, transcript, drawing: null, checking: false, last }))
      pumpRef.current()
      if (said !== null) scheduleReview()
    },
    [scheduleReview]
  )

  /** The conversation for the prompt, numbered, trimmed from the oldest end if it grows very long. */
  const conversation = (): string => {
    const { who, Who } = person()
    const lines = log.current.map((e, i) =>
      e.said === null
        ? `${i + 1}. (you checked the diagram against the conversation) -> ${e.result}`
        : e.struck
          ? `${i + 1}. (${Who} struck this out, so it no longer counts: ${JSON.stringify(e.said)}) -> ${e.result}`
          : e.heard
            ? `${i + 1}. ${JSON.stringify(e.said)} (${Who} corrected the transcript here, so these are ${who}'s words; what it changed was based on a mishearing and may be wrong) -> ${e.result}`
            : `${i + 1}. ${JSON.stringify(e.said)} -> ${e.result}`
    )
    let total = 0
    let first = lines.length
    while (first > 0 && total + lines[first - 1].length < MAX_CONVERSATION_CHARS) total += lines[--first].length + 1
    return [first > 0 ? '(the earliest part is left out)' : '', ...lines.slice(first)].filter(Boolean).join('\n') || '(nothing yet)'
  }

  const pump = useCallback(() => {
    if (turn.current) return
    let said: string | null
    if (queue.current.length) {
      said = queue.current.join(' ')
      queue.current = []
    } else if (reviewWanted.current) {
      said = null
      reviewWanted.current = false
      reviewedAt.current = log.current.length
    } else return
    window.clearTimeout(reviewTimer.current)
    const id = `live-${Date.now()}`
    turn.current = { id, text: said ?? '', reply: '' }
    setState((s) => ({ ...s, waiting: [], drawing: said, checking: said === null }))
    const { title, selected, all } = props.current
    const { who, Who } = person()
    const present = new Set(all().filter((e) => !e.isDeleted).map((e) => e.id))
    // Note when each hand deletion was first seen, so the model can tell whether they talked about it since.
    for (const id of drawn.current) {
      if (!present.has(id) && !liveRemoved.current.has(id) && !removedAt.current.has(id)) removedAt.current.set(id, log.current.length)
      if (present.has(id)) removedAt.current.delete(id)
    }
    const handRemoved = [...removedAt.current].map(([id, after]) => `${id} (after sentence ${after})`)
    const cleared = drawn.current.size > 0 && [...drawn.current].every((id) => !present.has(id))
    // Gus sends the part from "The open file" on again with every later message.
    const preferences = loadSettings().livePrompt.trim()
    const system = [
      rulesPrompt(who, Who),
      preferences
        ? `${Who}'s standing preferences for ${who}'s diagrams. Follow them whenever you add or move things (give "where" and "of" on add to place new components as they say), unless ${who} says otherwise in the moment:\n${preferences}`
        : '',
      `The open file is a live diagram titled ${JSON.stringify(title)}.`,
      `The whole conversation so far, oldest first, with what each part changed:\n${conversation()}`,
      cleared
        ? `${Who} deleted everything Live had drawn, after sentence ${Math.max(...removedAt.current.values())}. ${Who} is starting over.`
        : handRemoved.length
          ? `${Who} deleted these by hand. Leave each out unless ${who} talks about it again after that sentence: ${handRemoved.join(', ')}`
          : '',
      `The diagram as it is now:\n${describe(all(), selected())}`
    ]
      .filter(Boolean)
      .join('\n\n')
    const question = said === null ? reviewPrompt(who, Who) : `What ${who} just said, to act on now: ${JSON.stringify(said)}`
    const fallback = (): void => {
      if (turn.current?.id !== id) return
      api.sendChat(id, thread.current, MODEL, [
        { role: 'system', content: system },
        { role: 'user', content: question }
      ])
    }
    // The Live drawing model first (about half a second); Haiku through Gus if it cannot be reached.
    api
      .liveComplete([
        { role: 'system', content: system },
        { role: 'user', content: question }
      ])
      .then((reply) => turn.current?.id === id && finish(said, reply, null))
      .catch(fallback)
  }, [finish])
  pumpRef.current = pump

  // Replies from the Gus fallback, matched to the turn by id.
  useEffect(
    () =>
      api.onChat({
        delta: (id, text) => {
          if (turn.current?.id === id) turn.current.reply += text
        },
        set: (id, text) => {
          if (turn.current?.id === id) turn.current.reply = text
        },
        thinking: () => undefined,
        done: (id, error) => {
          const current = turn.current
          if (current?.id !== id) return
          finish(current.text || null, current.reply, error)
        }
      }),
    [finish]
  )

  const start = useCallback(async () => {
    if (stop.current) return
    thread.current = `live:${props.current.title}:${Date.now()}`
    queue.current = []
    log.current = []
    drawn.current = new Set()
    liveRemoved.current = new Set()
    removedAt.current = new Map()
    reviewedAt.current = 0
    // Read the addresses fresh, so a change in Settings needs no restart.
    const { transcriber, llmUrl, gus } = await loadServices()
    if (!transcriber) {
      setState((s) => ({ ...s, on: false, last: { text: 'Set the transcriber address in Settings → Services to use Live.', error: true } }))
      return
    }
    if (!llmUrl && !gus) {
      setState((s) => ({ ...s, on: false, last: { text: 'Set a Live drawing model (or a Gus server) in Settings → Services to use Live.', error: true } }))
      return
    }
    setState({ transcript: [], on: true, partial: '', waiting: [], drawing: null, checking: false, last: null })
    try {
      stop.current = await listen(transcriber, {
        partial: (text) => {
          // Words still coming in: they have not paused, so no check yet.
          if (text) window.clearTimeout(reviewTimer.current)
          setState((s) => ({ ...s, partial: text }))
        },
        sentence: (text) => {
          window.clearTimeout(reviewTimer.current)
          queue.current.push(text)
          setState((s) => ({ ...s, waiting: [...queue.current] }))
          pump()
        },
        ended: (error) => {
          stop.current = null
          setState((s) => ({ ...s, on: false, partial: '', last: error ? { text: error, error: true } : s.last }))
          // One last check once they stop, after whatever they said last has been drawn.
          if (!error && spokenSinceReview()) {
            reviewWanted.current = true
            pumpRef.current()
          }
        }
      })
    } catch (e) {
      const denied = e instanceof DOMException && e.name === 'NotAllowedError'
      setState((s) => ({
        ...s,
        on: false,
        last: {
          text: denied ? 'The microphone is blocked. Allow Excalidraw Local in System Settings → Privacy & Security → Microphone.' : String(e),
          error: true
        }
      }))
    }
  }, [pump])

  const end = useCallback(() => {
    stop.current?.()
    stop.current = null
  }, [])

  // Stop listening when the drawing closes or changes.
  useEffect(() => () => stop.current?.(), [title])

  /** Check the diagram against the conversation now, whatever is said or not. */
  const checkNow = useCallback(() => {
    reviewWanted.current = true
    pumpRef.current()
  }, [])

  /** Correct a sentence the transcriber got wrong, then check the diagram against it. */
  const edit = useCallback(
    (index: number, text: string) => {
      const entry = log.current[index]
      const said = text.trim()
      if (!entry || entry.said === null || !said || said === entry.said) return
      log.current[index] = { ...entry, said, heard: entry.heard ?? entry.said }
      setState((s) => ({ ...s, transcript: [...log.current] }))
      checkNow()
    },
    [checkNow]
  )

  /** Strike a sentence out, or put it back, then check the diagram against what is left. */
  const strike = useCallback(
    (index: number, struck: boolean) => {
      const entry = log.current[index]
      if (!entry || entry.said === null) return
      log.current[index] = { ...entry, struck }
      setState((s) => ({ ...s, transcript: [...log.current] }))
      checkNow()
    },
    [checkNow]
  )

  /** Hide the last message once listening has stopped. */
  const dismiss = useCallback(() => setState((s) => ({ ...s, last: null })), [])

  return { state, start, end, dismiss, edit, strike }
}
