/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type Database from '@tauri-apps/plugin-sql'

/** A real in-memory SQLite database built from the app's migrations, behind the plugin's API. */
export function testDatabase() {
  const sqlite = new DatabaseSync(':memory:')
  const dir = 'src-tauri/migrations'
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`${dir}/${file}`, 'utf8'))
  const db = {
    select: async (sql: string, values: SQLInputValue[] = []) => sqlite.prepare(sql).all(...values).map(row => ({ ...row })),
  } as unknown as Database
  return { db, exec: (sql: string) => sqlite.exec(sql) }
}
