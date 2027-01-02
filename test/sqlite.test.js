import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { RetryContractError, checkRetries } from '../index.js'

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

test('SQLite cleanup removes only synthetic contract keys', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, token TEXT UNIQUE, body TEXT)')
  db.prepare("INSERT INTO notes(token,body) VALUES ('existing-row', 'keep me')").run()
  const insert = db.prepare("INSERT INTO notes(token,body) VALUES (?, 'probe') ON CONFLICT(token) DO NOTHING")
  const lookup = db.prepare('SELECT id FROM notes WHERE token = ?')
  const count = db.prepare('SELECT count(*) AS n FROM notes WHERE token = ?')
  const del = db.prepare('DELETE FROM notes WHERE token = ?')

  await checkRetries(
    {
      send(key) {
        insert.run(key)
        return lookup.get(key).id
      },
      count: key => count.get(key).n
    },
    {
      cleanup(keys) {
        for (const key of keys) del.run(key)
      }
    }
  )

  assert.equal(db.prepare('SELECT count(*) AS n FROM notes').get().n, 1)
  assert.equal(db.prepare("SELECT token FROM notes").get().token, 'existing-row')
})

test('SQLite table without UNIQUE constraint fails replay contract', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, token TEXT, body TEXT)')
  const insert = db.prepare("INSERT INTO notes(token,body) VALUES (?, 'demo')")
  const count = db.prepare('SELECT count(*) AS n FROM notes WHERE token = ?')

  await assert.rejects(
    checkRetries({
      send(key) {
        return Number(insert.run(key).lastInsertRowid)
      },
      count: key => count.get(key).n
    }),
    err => {
      assert.ok(err instanceof RetryContractError)
      assert.equal(err.code, 'WRITE_COUNT_MISMATCH')
      assert.equal(err.scenario, 'sequential_replay')
      assert.equal(err.actual, 2)
      return true
    }
  )
})
