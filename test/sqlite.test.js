import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { checkRetries } from '../index.js'

test('SQLite unique key with replay lookup', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, token TEXT UNIQUE, body TEXT)')
  const insert = db.prepare("INSERT INTO notes(token,body) VALUES (?, 'demo') ON CONFLICT(token) DO NOTHING")
  const lookup = db.prepare('SELECT id FROM notes WHERE token = ?')
  const count = db.prepare('SELECT count(*) AS n FROM notes WHERE token = ?')
  await checkRetries({
    send(key) {
      insert.run(key)
      return lookup.get(key).id
    },
    count: key => count.get(key).n
  })
  assert.equal(db.prepare('SELECT count(*) AS n FROM notes').get().n, 4)
})
