import type { FolderSchema, Schema } from './schema'

export type TreeNode = {
  type: 'folder' | 'file'
  name: string
  /** Path relative to the drawings root, with forward slashes. '' is the root. */
  path: string
  children?: TreeNode[]
  /** A folder with a schema of its own. */
  schema?: true
}

/**
 * Merged drawings live in this hidden folder until saved: out of the file tree, deleted when
 * their tab closes and on every launch.
 */
export const MERGED_FOLDER = '.merged'
export const isMerged = (path: string): boolean => path.startsWith(MERGED_FOLDER + '/')

/** A search over the things drawings are tagged with. */
export type SearchQuery = { text?: string; type?: string; exact?: boolean; folder?: string }
export type SearchHit = { path: string; matches: { id: string; type: string; name?: string }[] }

/** A drawing's template data: published snapshots of the whole drawing. */
export type TemplateVersion = { version: number; date: string; note: string; elements: Record<string, unknown>[] }
export type TemplateData = { id: string; versions: TemplateVersion[] }
/** Which template, and which of its versions, a diagram was built from. */
export type BasedOn = { template: string; version: number }
export type TemplateIndex = { templates: { path: string; template: TemplateData }[]; diagrams: { path: string; basedOn: BasedOn }[] }

/**
 * Where the outside services are, and who is using the app. Empty means not set up.
 * `speaker` is the name prompts use for the person talking ("the user" when empty).
 */
export type Services = { speaker: string; gus: string; llmUrl: string; llmModel: string; transcriber: string }

export type SlideState = { index: number; count: number }
export type SlideCommand = 'next' | 'prev'

/** One way of illustrating something, as defined in the linked Claude skill. */
/** A kind or a domain. `projects` only means anything for a domain: the repos that select it. */
export type Kind = { slug: string; when: string; projects: string[]; files: string[] }
export type SkillInfo = { dir: string; found: boolean; kinds: Kind[]; domains: Kind[] }
export type SkillCollection = 'kinds' | 'domains'

/**
 * OpenAI chat completions, optionally for a model that also reads pictures, or `gus`: a
 * model the Gus server runs (the user's Claude plan, GLM and Qwen on the rig, Antigravity,
 * Codex), reached through Gus's own chat API. Gus models are listed by the server, not
 * added by hand.
 */
export type ModelSpec = 'chat' | 'chatVision' | 'gus'
export type ModelEntry = { id: string; name: string; spec: ModelSpec; address: string; model: string }

type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string | Part[] }

export type Api = {
  tree(): Promise<TreeNode[]>
  createFolder(parent: string): Promise<string>
  createFile(parent: string): Promise<string>
  /** A new drawing with the given contents. Returns its path. */
  createDrawing(parent: string, name: string, content: string): Promise<string>
  /** Every template, and every drawing built from one. */
  templateIndex(): Promise<TemplateIndex>
  read(path: string): Promise<string>
  write(path: string, data: string): Promise<void>
  writeSync(path: string, data: string): void
  rename(path: string, name: string): Promise<string>
  move(path: string, folder: string): Promise<string>
  trash(path: string): Promise<void>
  /** Replace a Mermaid file with the drawing converted from it. Returns the new path. */
  convert(path: string, data: string): Promise<string>
  /** Called with the paths that changed on disk, whoever changed them. */
  onChanged(listener: (paths: string[]) => void): () => void
  reveal(path: string): Promise<void>
  /** Play a drawing's frames as slides in a second window, starting at slide `index`. */
  openPresentation(path: string, index: number): Promise<void>
  closePresentation(): void
  /** Editor window to presentation window. */
  slideCommand(command: SlideCommand): void
  onSlideCommand(listener: (command: SlideCommand) => void): () => void
  /** Presentation window to editor window. Null once the presentation has closed. */
  reportSlide(state: SlideState): void
  onSlideState(listener: (state: SlideState | null) => void): () => void
  /** A drawing the app was asked to open before this window existed, if any. Clears it. */
  takeOpenRequest(): Promise<string | null>
  /** The drawings folder's absolute path. */
  root(): Promise<string>
  /** The schema that applies to a drawing or folder, and the folder it is defined in. */
  getSchema(path: string, isFolder?: boolean): Promise<FolderSchema | null>
  /** Write a folder's own schema, or with null remove it. */
  setSchema(folder: string, schema: Schema | null): Promise<void>
  searchDrawings(query: SearchQuery): Promise<SearchHit[]>
  /** Write a temporary drawing (a merge, a flattened trace) to the merged folder. Returns its path. */
  createMerged(name: string, content: string): Promise<string>
  /** Delete a temporary drawing. Refuses anything outside the merged folder. */
  discardMerged(path: string): Promise<void>
  /** Whether the diagram skill can regenerate code diagrams. */
  canRegenerate(): Promise<boolean>
  /** Rewrite a code diagram from its code, with the diagram skill's script. */
  regenerate(path: string): Promise<void>
  /** Every folder schema in the drawings folder. */
  listSchemas(): Promise<FolderSchema[]>
  /** Called when the app is asked to open a drawing, from Finder or `open -a`. */
  onOpenRequest(listener: (path: string) => void): () => void
  /** Called when Settings… is chosen from the app menu. */
  onOpenSettings(listener: () => void): () => void
  skillInfo(): Promise<SkillInfo>
  chooseSkillDir(): Promise<SkillInfo>
  revealSkill(): Promise<void>
  /** Pull and push the skill through git. Resolves to a status line. */
  syncSkill(): Promise<string>
  readKindFile(slug: string, file: string, collection?: SkillCollection): Promise<{ when: string; projects: string; body: string }>
  writeKindFile(slug: string, file: string, body: string, when: string, collection?: SkillCollection, projects?: string): Promise<void>
  createKind(name: string, when: string, collection?: SkillCollection, projects?: string): Promise<string>
  deleteKind(slug: string, collection?: SkillCollection): Promise<void>
  listModels(): Promise<ModelEntry[]>
  /** Add or update a model. `key` null keeps the saved API key, '' removes it. */
  saveModel(entry: Omit<ModelEntry, 'id'> & { id?: string }, key: string | null): Promise<string>
  removeModel(id: string): Promise<void>
  modelHasKey(id: string): Promise<boolean>
  /** Null when the model answered a test message, otherwise what went wrong. */
  testModel(entry: ModelEntry, key: string | null): Promise<string | null>
  /** Start a streamed reply. Its pieces arrive through onChat under the same id. */
  /** `thread` names the conversation, so a Gus model keeps one Gus chat per conversation. */
  sendChat(id: string, thread: string, modelId: string, messages: ChatMessage[]): void
  stopChat(id: string): void
  /**
   * `delta` appends to the reply, `set` replaces all of it (Gus replies arrive whole),
   * and `done` carries an error message, or null when the reply finished.
   */
  onChat(handlers: {
    delta(id: string, text: string): void
    set(id: string, text: string): void
    thinking(id: string): void
    done(id: string, error: string | null): void
  }): () => void
  /** The Gus server whose models the chat offers. '' turns them off. */
  gusAddress(): Promise<string>
  setGusAddress(address: string): Promise<string | null>
  /** A PNG data URL of a region of this window. */
  capture(rect: { x: number; y: number; width: number; height: number }): Promise<string>
  services(): Promise<Services>
  setServices(patch: Partial<Services>): Promise<Services>
  /** One live-drawing turn from the fast local model. Throws when it cannot be reached. */
  liveComplete(messages: ChatMessage[]): Promise<string>
  /** Append one live turn to the log on disk. */
  liveLog(entry: Record<string, unknown>): void
  readLibrary(): Promise<string | null>
  writeLibrary(data: string): Promise<void>
}
