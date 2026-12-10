import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { describe, expect, it, vi } from 'vitest'
import createKnex from 'knex'
import { SeedStore } from './store'
import { ObservationStore, errorDetails } from './observation-store'

describe('ObservationStore', () => {
  it('keeps an activity span and its raw error in one SQLite row, then exports that same row', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'seed-observations-'))
    let observations: ObservationStore | undefined
    let store: SeedStore | undefined
    try {
      observations = new ObservationStore(directory, 'MotusAI Seed')
      store = new SeedStore(directory, 'MotusAI Seed', observations)
      await store.load()
      const trace = { trace_id: 'trace-1', span_id: 'span-1', plugin_id: 'com.example.plugin',
        plugin_version: '1.0.0', request_id: 'request-1', operation: 'search.query', event: 'capability.invoke' }
      const started = observations.record({ ...trace, level: 'info', source: 'plugin-host',
        phase: 'started', message: 'Started.' })
      const error = new Error('original provider failure')
      const finished = observations.record({ ...trace, level: 'error', source: 'plugin-host',
        phase: 'failed', duration_ms: 37, ...errorDetails(error) })
      expect(finished.event_id).toBe(started.event_id)
      const page = await store.queryAudit()
      expect(page.total).toBe(1)
      expect(page.items[0]).toMatchObject({ id: started.event_id, traceId: 'trace-1', spanId: 'span-1',
        outcome: 'failed', durationMs: 37, errorMessage: error.message, errorStack: error.stack })
      const archive = await store.auditForDiagnostics('2000-01-01T00:00:00.000Z', '2100-01-01T00:00:00.000Z')
      expect(archive.count).toBe(1)
      const records = []
      for await (const entry of archive.entries) records.push(entry)
      expect(records).toEqual(page.items)
      expect((await stat(observations.databasePath)).mode & 0o777).toBe(0o600)
    } finally {
      await store?.close()
      await observations?.close()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('groups child calls under the root without counting them as separate top-level activity', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'seed-observations-'))
    const observations = new ObservationStore(directory, 'MotusAI Seed')
    const store = new SeedStore(directory, 'MotusAI Seed', observations)
    try {
      await store.load()
      const base = { level: 'info' as const, source: 'plugin-host' as const, event: 'capability.invoke',
        message: 'Started.', trace_id: 'trace-2', plugin_id: 'com.example.agent', request_id: 'request-2' }
      observations.record({ ...base, span_id: 'root', operation: 'task.run', phase: 'started' })
      observations.record({ ...base, span_id: 'child', parent_span_id: 'root', operation: 'search.query', phase: 'started' })
      const page = await store.queryAudit()
      expect(page.total).toBe(1)
      expect(page.items.map((entry) => [entry.spanId, entry.parentSpanId])).toEqual([['root', undefined], ['child', 'root']])
      await store.clearAudit()
      expect((await store.queryAudit()).items).toEqual([])
    } finally {
      await store.close()
      await observations.close()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('promotes the first visible call below a technical trace root without splitting its descendants', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'seed-observations-'))
    const observations = new ObservationStore(directory, 'MotusAI Seed')
    const store = new SeedStore(directory, 'MotusAI Seed', observations)
    try {
      await store.load()
      const base = { level: 'info' as const, source: 'plugin-host' as const,
        message: 'Started.', trace_id: 'trace-promoted', phase: 'started' as const }
      observations.record({ ...base, event: 'host.invoke', span_id: 'broker-root',
        operation: 'seed.capabilities.invoke', plugin_id: 'com.example.caller' })
      observations.record({ ...base, event: 'capability.invoke', span_id: 'agent', parent_span_id: 'broker-root',
        operation: 'agent.messages.submit', plugin_id: 'com.example.agent' })
      observations.record({ ...base, event: 'capability.execute', span_id: 'agent-execute', parent_span_id: 'agent',
        operation: 'agent.messages.submit', plugin_id: 'com.example.agent',
        details: { activity_visibility: 'technical' } })
      observations.record({ ...base, event: 'host.invoke', span_id: 'files-broker', parent_span_id: 'agent-execute',
        operation: 'seed.capabilities.invoke', plugin_id: 'com.example.agent' })
      observations.record({ ...base, event: 'capability.invoke', span_id: 'files', parent_span_id: 'files-broker',
        operation: 'files.list_directory', plugin_id: 'com.example.files' })

      const page = await store.queryAudit()
      expect(page.total).toBe(1)
      expect(page.items.map((entry) => entry.spanId)).toEqual([
        'agent',
        'agent-execute',
        'files-broker',
        'files',
      ])
    } finally {
      await store.close()
      await observations.close()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('does not leak a sibling root\'s children into a paginated call tree', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'seed-observations-'))
    const observations = new ObservationStore(directory, 'MotusAI Seed')
    const store = new SeedStore(directory, 'MotusAI Seed', observations)
    try {
      await store.load()
      const base = { level: 'info' as const, source: 'plugin-host' as const, event: 'capability.invoke',
        message: 'Started.', plugin_id: 'com.example.plugin', trace_id: 'shared-trace', phase: 'started' as const }
      for (const root of ['one', 'two']) {
        observations.record({ ...base, span_id: root, operation: `task.${root}` })
        observations.record({ ...base, span_id: `${root}-child`, parent_span_id: root, operation: `child.${root}` })
      }
      const page = await store.queryAudit({ limit: 1 })
      expect(page.total).toBe(2)
      expect(page.items).toHaveLength(2)
      expect(page.items[1].parentSpanId).toBe(page.items[0].spanId)
    } finally { await store.close(); await observations.close(); await rm(directory, { recursive: true, force: true }) }
  })

  it('keeps internal host service calls in diagnostics without presenting them as user activities', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'seed-observations-'))
    const observations = new ObservationStore(directory, 'MotusAI Seed')
    const store = new SeedStore(directory, 'MotusAI Seed', observations)
    try {
      await store.load()
      observations.record({ level: 'info', source: 'plugin-host', event: 'host.invoke',
        message: 'Configuration loaded.', plugin_id: 'com.example.plugin', operation: 'seed.configuration',
        trace_id: 'internal-trace', span_id: 'internal-span', phase: 'completed' })
      expect((await store.queryAudit()).total).toBe(0)
      const archive = await store.auditForDiagnostics('2000-01-01T00:00:00.000Z', '2100-01-01T00:00:00.000Z')
      expect(archive.count).toBe(1)
      for await (const row of archive.entries) expect(row.visibility).toBe('technical')
    } finally { await store.close(); await observations.close(); await rm(directory, { recursive: true, force: true }) }
  })

  it('keeps management data-source refreshes in diagnostics without presenting them as user activities', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'seed-observations-'))
    const observations = new ObservationStore(directory, 'MotusAI Seed')
    const store = new SeedStore(directory, 'MotusAI Seed', observations)
    try {
      await store.load()
      observations.record({ level: 'info', source: 'plugin-host', event: 'capability.invoke',
        message: 'Capability invocation completed.', plugin_id: 'com.example.plugin', operation: 'skills.view',
        trace_id: 'management-trace', span_id: 'management-span', phase: 'completed',
        details: { activity_visibility: 'technical' } })
      expect((await store.queryAudit()).total).toBe(0)
      const archive = await store.auditForDiagnostics('2000-01-01T00:00:00.000Z', '2100-01-01T00:00:00.000Z')
      expect(archive.count).toBe(1)
      for await (const row of archive.entries) expect(row).toMatchObject({
        operation: 'skills.view', visibility: 'technical', diagnosticDetails: { activity_visibility: 'technical' },
      })
    } finally { await store.close(); await observations.close(); await rm(directory, { recursive: true, force: true }) }
  })

  it('does not block Main when another connection holds a write transaction', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'seed-observations-'))
    const observations = new ObservationStore(directory, 'MotusAI Seed')
    const store = new SeedStore(directory, 'MotusAI Seed', observations)
    let release!: () => void
    let entered!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    const inside = new Promise<void>((resolve) => { entered = resolve })
    const knex = createKnex({ client: 'better-sqlite3', connection: { filename: observations.databasePath }, useNullAsDefault: true })
    try {
      await store.load()
      const transaction = knex.transaction(async (trx) => {
        await trx('app_settings').insert({ key: 'observation-test-lock', value: 'held' })
        entered()
        await held
      })
      await inside
      const before = performance.now()
      observations.record({ level: 'error', source: 'main', event: 'lock.test', message: 'held transaction' })
      expect(performance.now() - before).toBeLessThan(100)
      release()
      await transaction
      await observations.flush()
      const archive = await store.auditForDiagnostics('2000-01-01T00:00:00.000Z', '2100-01-01T00:00:00.000Z')
      expect(archive.count).toBe(1)
    } finally {
      release()
      await knex.destroy()
      await store.close()
      await observations.close()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('marks unfinished calls interrupted after a process restart', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'seed-observations-'))
    try {
      const first = new ObservationStore(directory, 'MotusAI Seed')
      first.record({ level: 'info', source: 'plugin-host', event: 'capability.invoke', message: 'Started.',
        plugin_id: 'com.example.plugin', operation: 'task.run', trace_id: 'trace-restart', span_id: 'span-restart', phase: 'started' })
      await first.close()
      const second = new ObservationStore(directory, 'MotusAI Seed')
      const store = new SeedStore(directory, 'MotusAI Seed', second)
      try {
        await store.load()
        expect((await store.queryAudit()).items[0]).toMatchObject({ outcome: 'interrupted', errorCode: 'process_interrupted' })
      } finally { await store.close(); await second.close() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  it('trims excess technical diagnostics to maxTechnicalRows while preserving user activity and span ancestry', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'seed-observations-'))
    const observations = new ObservationStore(directory, 'MotusAI Seed', {
      diagnosticRetentionDays: 7,
      maxTechnicalRows: 100,
      pruneBatchSize: 5_000,
    })
    const knex = createKnex({ client: 'better-sqlite3', connection: { filename: observations.databasePath }, useNullAsDefault: true })
    const event = { level: 'info' as const, source: 'main' as const, event: 'retention.test', message: 'Retention test' }
    try {
      const rows = knex('observation_records')
      await rows.clone().insert([
        {
          id: 'user-activity', timestamp: '2000-01-01T00:00:00.000Z', source: 'system', operation: 'user.action',
          category: 'system', risk: 'read', outcome: 'allowed', summary: 'User action', visibility: 'activity',
          span_id: 'activity-child', parent_span_id: 'ancient-parent-span', trace_id: 'ancient-trace',
        },
        {
          id: 'ancient-parent-row', timestamp: '2000-01-01T00:00:00.000Z', source: 'system', operation: 'host.invoke',
          category: 'system', risk: 'read', outcome: 'allowed', summary: 'Ancient parent', visibility: 'technical',
          span_id: 'ancient-parent-span', trace_id: 'ancient-trace',
        },
      ])
      await knex.raw(`
        WITH RECURSIVE fixture(n) AS (
          VALUES (1)
          UNION ALL SELECT n + 1 FROM fixture WHERE n < 800
        )
        INSERT INTO observation_records (id, timestamp, source, operation, category, risk, outcome, summary, visibility)
        SELECT 'fixture-' || n, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 days', printf('+%d seconds', n)),
          'system', 'host.invoke', 'system', 'read', 'allowed', 'Retention fixture', 'technical' FROM fixture
      `)
      for (let index = 0; index < 500; index++) observations.record(event)
      await observations.flush()
      expect(
        await rows.clone().where({ visibility: 'technical' }).whereNot({ id: 'ancient-parent-row' }).count({ total: '*' }).first(),
      ).toEqual({ total: 100 })
      expect(await rows.clone().where({ visibility: 'activity' }).pluck('id')).toEqual(['user-activity'])
      expect(await rows.clone().where({ id: 'ancient-parent-row' }).pluck('id')).toEqual(['ancient-parent-row'])
    } finally {
      await knex.destroy()
      await observations.close()
      await rm(directory, { recursive: true, force: true })
    }
  }, 15_000)

  it('expires technical diagnostics older than 7 days while preserving activity history and retained span ancestry', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'seed-observations-'))
    try {
      const first = new ObservationStore(directory, 'MotusAI Seed')
      await first.close()
      const knex = createKnex({ client: 'better-sqlite3', connection: { filename: first.databasePath }, useNullAsDefault: true })
      await knex.schema.createTable('audit_entries', (table) => { table.text('id') })
      await knex('audit_entries').insert({ id: 'legacy-activity' })
      const now = new Date()
      const old = { timestamp: new Date(now.getTime() - 8 * 86_400_000).toISOString(), source: 'system',
        operation: 'retention.test', category: 'system', risk: 'read', outcome: 'allowed', summary: 'Retention test' }
      const technical = { ...old, visibility: 'technical', trace_id: 'mixed-trace' }
      await knex('observation_records').insert([
        { ...old, id: 'visible-root', visibility: 'activity', span_id: 'root', trace_id: 'mixed-trace' },
        { ...technical, id: 'old-bridge', span_id: 'bridge', parent_span_id: 'root' },
        { ...technical, id: 'old-bridge-child', span_id: 'bridge-child', parent_span_id: 'bridge' },
        { ...old, id: 'visible-child', visibility: 'activity', parent_span_id: 'bridge-child', trace_id: 'mixed-trace' },
        { ...technical, id: 'old-parent-of-recent-diagnostic', span_id: 'old-parent' },
        { ...technical, id: 'recent-diagnostic', timestamp: new Date(now.getTime() - 6 * 86_400_000).toISOString(),
          parent_span_id: 'old-parent' },
        { ...technical, id: 'expired-sibling', parent_span_id: 'root' },
        { ...old, id: 'expired-standalone', visibility: 'technical' },
      ])
      await knex.destroy()

      const second = new ObservationStore(directory, 'MotusAI Seed')
      try {
        const store = new SeedStore(directory, 'MotusAI Seed', second)
        try {
          await store.load()
          expect((await store.queryAudit()).total).toBe(1)
          const verifier = createKnex({ client: 'better-sqlite3',
            connection: { filename: second.databasePath }, useNullAsDefault: true })
          try {
            expect(await verifier('audit_entries').pluck('id')).toEqual(['legacy-activity'])
            expect(await verifier('observation_records').orderBy('id').pluck('id')).toEqual([
              'old-bridge', 'old-bridge-child', 'old-parent-of-recent-diagnostic', 'recent-diagnostic',
              'visible-child', 'visible-root',
            ])
          }
          finally { await verifier.destroy() }
        } finally { await store.close() }
      } finally { await second.close() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  it('coalesces repeated identical errors within 60s window and writes repeat_count summary without redundant stack', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'seed-observations-'))
    const observations = new ObservationStore(directory, 'MotusAI Seed', { errorThrottleWindowMs: 60_000 })
    const knex = createKnex({ client: 'better-sqlite3', connection: { filename: observations.databasePath }, useNullAsDefault: true })
    try {
      for (let i = 0; i < 10; i++) {
        observations.record({
          level: 'error',
          source: 'plugin-host',
          plugin_id: 'com.motusai.seed.edge',
          event: 'host.invoke',
          operation: 'workbench_cloud.edge_command',
          error_code: 'unauthorized',
          error_name: 'Error',
          error_stack: 'Error: unauthorized\n    at edgeCommand (service.ts:1:1)',
          message: '请先连接 Seed Edge',
        })
      }
      await observations.flush()

      const records = await knex('observation_records').orderBy('timestamp', 'asc').select('*')
      expect(records).toHaveLength(2)
      const original = records.find((record) => record.error_stack !== null)
      const summary = records.find((record) => record.error_stack === null)
      expect(original?.error_stack).toContain('edgeCommand')
      expect(summary).toBeDefined()
      const details = JSON.parse(String(summary!.diagnostic_details))
      expect(details.repeat_count).toBe(9)
    } finally {
      await knex.destroy()
      await observations.close()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('still completes open started spans while stripping redundant error_stack on repeated failures', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'seed-observations-'))
    const observations = new ObservationStore(directory, 'MotusAI Seed', { errorThrottleWindowMs: 60_000 })
    const knex = createKnex({ client: 'better-sqlite3', connection: { filename: observations.databasePath }, useNullAsDefault: true })
    try {
      observations.record({
        level: 'error',
        source: 'connector',
        plugin_id: 'com.motusai.seed.edge',
        event: 'capability.execute',
        operation: 'workbench_cloud.edge_command',
        error_code: 'unauthorized',
        error_stack: 'Error: stack-1',
        message: 'unauthorized',
        span_id: 'span-1',
        phase: 'failed',
      })
      observations.record({
        level: 'info',
        source: 'connector',
        plugin_id: 'com.motusai.seed.edge',
        event: 'capability.execute',
        operation: 'workbench_cloud.edge_command',
        message: 'started',
        span_id: 'span-2',
        phase: 'started',
      })
      observations.record({
        level: 'error',
        source: 'connector',
        plugin_id: 'com.motusai.seed.edge',
        event: 'capability.execute',
        operation: 'workbench_cloud.edge_command',
        error_code: 'unauthorized',
        error_stack: 'Error: stack-2',
        message: 'unauthorized',
        span_id: 'span-2',
        phase: 'failed',
      })
      await observations.flush()

      const records = await knex('observation_records').orderBy('id', 'asc').select('*')
      expect(records).toHaveLength(2)
      const second = records.find((row) => row.span_id === 'span-2')
      expect(second?.outcome).toBe('failed')
      expect(second?.error_stack).toBeNull()
    } finally {
      await knex.destroy()
      await observations.close()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('waits out transient startup database locks via startupBusyTimeoutMs and resets busy_timeout to 0 afterwards', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'seed-observations-'))
    const seed = new ObservationStore(directory, 'MotusAI Seed')
    const dbPath = seed.databasePath
    await seed.close()

    const workerCode = `
      const { parentPort, workerData } = require('node:worker_threads');
      const Sqlite = require('better-sqlite3');
      const db = new Sqlite(workerData.dbPath);
      db.exec('BEGIN EXCLUSIVE');
      parentPort.postMessage('locked');
      setTimeout(() => {
        db.exec('COMMIT');
        db.close();
        parentPort.postMessage('released');
      }, 150);
    `
    const worker = new Worker(workerCode, { eval: true, workerData: { dbPath } })
    try {
      await new Promise<void>((resolve, reject) => {
        worker.once('message', (msg) => (msg === 'locked' ? resolve() : reject(new Error(String(msg)))))
        worker.once('error', reject)
      })

      const store = new ObservationStore(directory, 'MotusAI Seed', { startupBusyTimeoutMs: 2_000 })
      try {
        const checker = (store as unknown as { database: { pragma(sql: string): Array<{ timeout?: number }> } }).database
        expect(checker.pragma('busy_timeout')).toEqual([{ timeout: 0 }])
      } finally {
        await store.close()
      }
    } finally {
      await worker.terminate()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('skips startup prune gracefully without crashing if startup prune hits SQLITE_BUSY', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'seed-observations-'))
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const pruneSpy = vi
      .spyOn(ObservationStore.prototype as unknown as { prune: (drainAll?: boolean) => void }, 'prune')
      .mockImplementation(() => {
        throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' })
      })
    try {
      const store = new ObservationStore(directory, 'MotusAI Seed')
      await store.close()
      expect(pruneSpy).toHaveBeenCalledWith(true)
      expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('Observation startup prune skipped: database is locked'))
    } finally {
      pruneSpy.mockRestore()
      stderrSpy.mockRestore()
      await rm(directory, { recursive: true, force: true })
    }
  })
})
