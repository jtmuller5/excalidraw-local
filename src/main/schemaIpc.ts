import { ipcMain } from 'electron'
import { schemaFoldersIn, schemaFor, searchDrawings, writeSchema } from './schemas'
import type { Schema } from '../schema'
import type { SearchQuery } from '../shared'

export function registerSchemaIpc(root: string, check: (rel: string) => void): void {
  ipcMain.handle('getSchema', (_e, path: string, isFolder?: boolean) => {
    check(path)
    return schemaFor(root, path, isFolder)
  })
  ipcMain.handle('setSchema', (_e, folder: string, schema: Schema | null) => {
    check(folder)
    return writeSchema(root, folder, schema)
  })
  ipcMain.handle('listSchemas', async () => Promise.all((await schemaFoldersIn(root)).map(async (folder) => (await schemaFor(root, folder, true))!)))
  ipcMain.handle('searchDrawings', (_e, query: SearchQuery) => {
    if (query.folder) check(query.folder)
    return searchDrawings(root, query)
  })
}
