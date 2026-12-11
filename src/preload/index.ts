import { contextBridge, ipcRenderer } from 'electron'
import type { Api } from '../shared'

const call =
  (channel: string) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke(channel, ...args)

const listen =
  <T>(channel: string) =>
  (listener: (value: T) => void) => {
    const handler = (_e: unknown, value: T): void => listener(value)
    ipcRenderer.on(channel, handler)
    return () => void ipcRenderer.removeListener(channel, handler)
  }

const api: Api = {
  tree: call('tree'),
  createFolder: call('createFolder'),
  createFile: call('createFile'),
  createDrawing: call('createDrawing'),
  templateIndex: call('templateIndex'),
  read: call('read'),
  write: call('write'),
  writeSync: (path, data) => void ipcRenderer.sendSync('writeSync', path, data),
  rename: call('rename'),
  move: call('move'),
  trash: call('trash'),
  convert: call('convert'),
  onChanged: listen('changed'),
  openPresentation: call('openPresentation'),
  closePresentation: () => ipcRenderer.send('closePresentation'),
  slideCommand: (command) => ipcRenderer.send('slideCommand', command),
  onSlideCommand: listen('slideCommand'),
  reportSlide: (state) => ipcRenderer.send('slideState', state),
  onSlideState: listen('slideState'),
  skillInfo: call('skill:info'),
  chooseSkillDir: call('skill:chooseDir'),
  revealSkill: call('skill:reveal'),
  syncSkill: call('skill:sync'),
  readKindFile: call('skill:read'),
  writeKindFile: call('skill:write'),
  createKind: call('skill:create'),
  deleteKind: call('skill:delete'),
  listModels: call('models:list'),
  saveModel: call('models:save'),
  removeModel: call('models:remove'),
  modelHasKey: call('models:hasKey'),
  testModel: call('models:test'),
  sendChat: (id, thread, modelId, messages) => ipcRenderer.send('chat:send', id, thread, modelId, messages),
  gusAddress: call('gus:address'),
  setGusAddress: call('gus:setAddress'),
  stopChat: (id) => ipcRenderer.send('chat:stop', id),
  onChat: ({ delta, set, thinking, done }) => {
    const onDelta = (_e: unknown, id: string, text: string): void => delta(id, text)
    const onSet = (_e: unknown, id: string, text: string): void => set(id, text)
    const onThinking = (_e: unknown, id: string): void => thinking(id)
    const onDone = (_e: unknown, id: string, error: string | null): void => done(id, error)
    ipcRenderer.on('chat:delta', onDelta)
    ipcRenderer.on('chat:set', onSet)
    ipcRenderer.on('chat:thinking', onThinking)
    ipcRenderer.on('chat:done', onDone)
    return () => {
      ipcRenderer.removeListener('chat:delta', onDelta)
      ipcRenderer.removeListener('chat:set', onSet)
      ipcRenderer.removeListener('chat:thinking', onThinking)
      ipcRenderer.removeListener('chat:done', onDone)
    }
  },
  capture: call('chat:capture'),
  takeOpenRequest: call('takeOpenRequest'),
  root: call('root'),
  getSchema: call('getSchema'),
  setSchema: call('setSchema'),
  searchDrawings: call('searchDrawings'),
  listSchemas: call('listSchemas'),
  createMerged: call('createMerged'),
  canRegenerate: call('canRegenerate'),
  regenerate: call('regenerate'),
  discardMerged: call('discardMerged'),
  onOpenRequest: listen('openRequest'),
  onOpenSettings: listen('openSettings'),
  reveal: call('reveal'),
  services: call('services:get'),
  setServices: call('services:set'),
  liveComplete: call('live:complete'),
  liveLog: (entry) => ipcRenderer.send('live:log', entry),
  readLibrary: call('readLibrary'),
  writeLibrary: call('writeLibrary')
}

// The preload also runs in frames, so a split pane (this app again) gets the API. Pages
// written by agents are frames too, served as drawing://, and must never get it.
if (location.protocol !== 'drawing:') contextBridge.exposeInMainWorld('api', api)
