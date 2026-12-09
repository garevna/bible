/// <reference types="node" />
// For the tests only: they run in Node, the SQLite of Node stands for D1 (the worker itself knows no Node)
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/**
 * D1 over the SQLite of Node, with the tables of the migrations given: the same SQL, the calls the
 * stores use; migrate applies one more later (a migration that copies what is there)
 */
export function sqliteD1(migrations: string[] = []): D1Database & { migrate(name: string): void } {
  const db = new DatabaseSync(':memory:')
  const migrate = (name: string) =>
    db.exec(readFileSync(join(import.meta.dirname, '../migrations', name), 'utf8'))
  migrations.forEach(migrate)
  // D1 binds ?1 wherever it stands; the SQLite of Node takes the values in the order of the marks
  const prepared = (sql: string, params: unknown[]) => {
    const order: number[] = []
    const text = sql.replace(/\?(\d+)/g, (_, index) => (order.push(Number(index) - 1), '?'))
    const values = (order.length ? order.map((index) => params[index]) : params) as never[]
    return { query: db.prepare(text), values }
  }
  const statement = (sql: string, params: unknown[] = []) => ({
    bind: (...values: unknown[]) => statement(sql, values),
    first: async () => {
      const { query, values } = prepared(sql, params)
      return query.get(...values) ?? null
    },
    all: async () => {
      const { query, values } = prepared(sql, params)
      return { results: query.all(...values) }
    },
    run: async () => {
      const { query, values } = prepared(sql, params)
      query.run(...values)
      return { success: true }
    }
  })
  // a batch of D1 is one transaction
  const batch = async (statements: { run(): Promise<unknown> }[]) => {
    db.exec('BEGIN')
    try {
      const results = []
      for (const item of statements) results.push(await item.run())
      db.exec('COMMIT')
      return results
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  return { prepare: (sql: string) => statement(sql), batch, migrate } as unknown as D1Database & {
    migrate(name: string): void
  }
}
