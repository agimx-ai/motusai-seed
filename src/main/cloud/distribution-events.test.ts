import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { SeedDistributionEvents } from './distribution-events'

class FakeSocket extends EventEmitter {
  readyState: number = WebSocket.CONNECTING
  ping = vi.fn()
  close = vi.fn(() => {
    this.readyState = WebSocket.CLOSED
  })
  terminate = vi.fn(() => {
    if (this.readyState === WebSocket.CLOSED) return
    this.readyState = WebSocket.CLOSED
    this.emit('close')
  })

  open() {
    this.readyState = WebSocket.OPEN
    this.emit('open')
  }
}

function setup() {
  const sockets: FakeSocket[] = []
  const connected = vi.fn()
  const received = vi.fn()
  const events = new SeedDistributionEvents(received, connected, {
    createSocket: () => {
      const socket = new FakeSocket()
      sockets.push(socket)
      return socket as unknown as WebSocket
    },
    random: () => 0,
    reconnectBaseDelayMs: 100,
    reconnectMaxDelayMs: 800,
    connectTimeoutMs: 50,
    heartbeatIntervalMs: 200,
    heartbeatTimeoutMs: 50,
    stableConnectionMs: 300,
  })
  return { events, sockets, connected, received }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('SeedDistributionEvents', () => {
  it('receives experience article changes on the existing distribution connection', () => {
    vi.useFakeTimers()
    const { events, sockets, received } = setup()
    events.configure('https://cloud.example.com/api/v1/distributions/motusai/events')
    sockets[0].open()
    const notice = {
      ver: 1, type: 'experience.articles.changed', dist_id: 'motusai',
      revision: '11111111-1111-4111-8111-111111111111', occurred_at: '2026-11-11T12:00:00.000Z',
    }
    sockets[0].emit('message', JSON.stringify(notice))
    expect(received).toHaveBeenCalledExactlyOnceWith(notice)
    expect(sockets).toHaveLength(1)
    events.stop()
  })

  it('receives org.models.changed events on the distribution connection', () => {
    vi.useFakeTimers()
    const { events, sockets, received } = setup()
    events.configure('https://cloud.example.com/api/v1/distributions/motusai/events')
    sockets[0].open()
    const notice = {
      ver: 1, type: 'org.models.changed', dist_id: 'motusai',
      revision: '22222222-2222-4222-8222-222222222222', occurred_at: '2026-12-04T12:00:00.000Z',
    }
    sockets[0].emit('message', JSON.stringify(notice))
    expect(received).toHaveBeenCalledExactlyOnceWith(notice)
    events.stop()
  })

  it('terminates a connection that does not finish its handshake and reconnects', () => {
    vi.useFakeTimers()
    const { events, sockets } = setup()
    events.configure('https://cloud.example.com/api/v1/distributions/motusai/events')

    expect(sockets).toHaveLength(1)
    vi.advanceTimersByTime(50)
    expect(sockets[0].terminate).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(50)
    expect(sockets).toHaveLength(2)
    events.stop()
  })

  it('uses ping and pong to detect a silently dead connection', () => {
    vi.useFakeTimers()
    const { events, sockets, connected } = setup()
    events.configure('https://cloud.example.com/api/v1/distributions/motusai/events')
    sockets[0].open()

    expect(connected).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(200)
    expect(sockets[0].ping).toHaveBeenCalledOnce()
    sockets[0].emit('pong')
    vi.advanceTimersByTime(200)
    expect(sockets[0].ping).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(50)
    expect(sockets[0].terminate).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(50)
    expect(sockets).toHaveLength(2)
    events.stop()
  })

  it('reconnects immediately after the system resumes', () => {
    vi.useFakeTimers()
    const { events, sockets } = setup()
    events.configure('https://cloud.example.com/api/v1/distributions/motusai/events')
    sockets[0].open()

    events.reconnectNow()

    expect(sockets[0].terminate).toHaveBeenCalledOnce()
    expect(sockets).toHaveLength(2)
    events.stop()
  })

  it.each(['resume', 'reconfigure', 'stop'] as const)(
    'handles an aborted handshake when %s retires a real WebSocket',
    async (action) => {
      const sockets: WebSocket[] = []
      const events = new SeedDistributionEvents(vi.fn(), vi.fn(), {
        createSocket: (url) => {
          const socket = new WebSocket(url)
          sockets.push(socket)
          return socket
        },
      })

      try {
        // Retire each socket synchronously, before any network connection can open.
        events.configure('http://127.0.0.1:1/events')
        expect(sockets[0].readyState).toBe(WebSocket.CONNECTING)

        if (action === 'resume') {
          events.reconnectNow()
          events.reconnectNow()
          expect(sockets).toHaveLength(3)
        } else if (action === 'reconfigure') {
          events.configure('http://127.0.0.1:1/other-events')
          expect(sockets).toHaveLength(2)
        }
        events.stop()

        // ws emits the handshake-abort error and close on the next tick.
        await new Promise<void>((resolve) => setImmediate(resolve))
        expect(sockets.every((socket) => socket.readyState === WebSocket.CLOSED)).toBe(true)
      } finally {
        events.stop()
      }
    },
  )
})
