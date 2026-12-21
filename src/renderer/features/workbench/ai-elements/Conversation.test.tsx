// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Conversation,
  ConversationContent,
  ConversationFooter,
  ConversationScrollButton,
} from './Conversation';

type ResizeObserverCallback = (entries: ResizeObserverEntry[], observer: ResizeObserver) => void;

class MockResizeObserver {
  static instances: MockResizeObserver[] = [];
  callback: ResizeObserverCallback;
  targets: Element[] = [];

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    MockResizeObserver.instances.push(this);
  }

  observe(target: Element) {
    this.targets.push(target);
  }

  unobserve(target: Element) {
    this.targets = this.targets.filter((item) => item !== target);
  }

  disconnect() {
    this.targets = [];
  }

  trigger() {
    this.callback([], this as unknown as ResizeObserver);
  }
}

function mockScrollMetrics(
  el: HTMLElement,
  initial: { scrollHeight: number; clientHeight: number; scrollTop?: number },
) {
  let scrollHeight = initial.scrollHeight;
  let clientHeight = initial.clientHeight;
  let scrollTop = initial.scrollTop ?? 0;

  Object.defineProperty(el, 'scrollHeight', {
    configurable: true,
    get: () => scrollHeight,
  });
  Object.defineProperty(el, 'clientHeight', {
    configurable: true,
    get: () => clientHeight,
  });
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (next: number) => {
      scrollTop = Math.max(0, Math.min(next, scrollHeight));
    },
  });

  const scrollToSpy = vi.fn((options?: ScrollToOptions | number, y?: number) => {
    if (typeof options === 'number') {
      scrollTop = y ?? options;
    } else if (options && typeof options.top === 'number') {
      scrollTop = options.top;
    }
  });
  Object.defineProperty(el, 'scrollTo', {
    configurable: true,
    value: scrollToSpy,
  });

  return {
    setMetrics(next: Partial<{ scrollHeight: number; clientHeight: number; scrollTop: number }>) {
      if (typeof next.scrollHeight === 'number') scrollHeight = next.scrollHeight;
      if (typeof next.clientHeight === 'number') clientHeight = next.clientHeight;
      if (typeof next.scrollTop === 'number') scrollTop = next.scrollTop;
    },
    getScrollTop: () => scrollTop,
    scrollToSpy,
  };
}

describe('Conversation scroll tracking', () => {
  const OriginalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    MockResizeObserver.instances = [];
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    cleanup();
    globalThis.ResizeObserver = OriginalResizeObserver;
  });

  it('follows stickKey updates and ResizeObserver height growth while pinned, and yields when user scrolls up', () => {
    const { container, rerender } = render(
      <Conversation resetKey="room-a:0" stickKey="m1">
        <ConversationContent>
          <div>Message 1</div>
        </ConversationContent>
        <ConversationScrollButton label="回到底部" />
      </Conversation>,
    );

    const scrollEl = container.querySelector('.overflow-y-auto') as HTMLElement;
    expect(scrollEl).toBeTruthy();

    const metrics = mockScrollMetrics(scrollEl, {
      scrollHeight: 1200,
      clientHeight: 400,
      scrollTop: 0,
    });

    // Trigger stickKey update -> snaps to bottom
    rerender(
      <Conversation resetKey="room-a:0" stickKey="m2">
        <ConversationContent>
          <div>Message 1</div>
          <div>Message 2</div>
        </ConversationContent>
        <ConversationScrollButton label="回到底部" />
      </Conversation>,
    );
    expect(metrics.getScrollTop()).toBe(1200);
    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull();

    // Async image / Markdown table expands height while pinned -> ResizeObserver follows bottom
    metrics.setMetrics({ scrollHeight: 1520 });
    act(() => {
      MockResizeObserver.instances.forEach((ro) => ro.trigger());
    });
    expect(metrics.getScrollTop()).toBe(1520);

    // User scrolls up -> immediately yields control and shows scroll-to-bottom button
    metrics.setMetrics({ scrollTop: 400 });
    fireEvent.wheel(scrollEl, { deltaY: -120 });
    fireEvent.scroll(scrollEl);
    expect(screen.getByRole('button', { name: '回到底部' })).toBeTruthy();

    // New message arrives while unpinned -> must NOT yank viewport back down
    metrics.setMetrics({ scrollHeight: 1800 });
    rerender(
      <Conversation resetKey="room-a:0" stickKey="m3">
        <ConversationContent>
          <div>Message 1</div>
          <div>Message 2</div>
          <div>Message 3</div>
        </ConversationContent>
        <ConversationScrollButton label="回到底部" />
      </Conversation>,
    );
    act(() => {
      MockResizeObserver.instances.forEach((ro) => ro.trigger());
    });
    expect(metrics.getScrollTop()).toBe(400);
    expect(screen.getByRole('button', { name: '回到底部' })).toBeTruthy();

    // Changing resetKey (e.g., switching rooms or sending a message) re-pins and snaps to bottom
    rerender(
      <Conversation resetKey="room-b:0" stickKey="b1">
        <ConversationContent>
          <div>Room B</div>
        </ConversationContent>
        <ConversationScrollButton label="回到底部" />
      </Conversation>,
    );
    expect(metrics.getScrollTop()).toBe(1800);
    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull();
  });

  it('keeps smooth scroll-to-bottom pinned across intermediate scroll frames until bottom is reached', () => {
    const { container } = render(
      <Conversation resetKey="room-a:0" stickKey="m1">
        <ConversationContent>
          <div>History</div>
        </ConversationContent>
        <ConversationScrollButton label="回到底部" />
      </Conversation>,
    );

    const scrollEl = container.querySelector('.overflow-y-auto') as HTMLElement;
    const metrics = mockScrollMetrics(scrollEl, {
      scrollHeight: 2000,
      clientHeight: 400,
      scrollTop: 1600,
    });

    // Establish initial bottom scrollTop, then scroll up
    fireEvent.scroll(scrollEl);
    metrics.setMetrics({ scrollTop: 300 });
    fireEvent.scroll(scrollEl);

    const button = screen.getByRole('button', { name: '回到底部' });
    // Override scrollTo to simulate smooth animation starting at intermediate offset
    metrics.scrollToSpy.mockImplementationOnce(() => {
      metrics.setMetrics({ scrollTop: 700 });
    });

    fireEvent.click(button);
    // Intermediate downward scroll event should NOT immediately cancel pin or re-show button
    fireEvent.scroll(scrollEl);
    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull();
  });

  it('measures ConversationFooter height to pad scrollable content and lift ConversationScrollButton above the composer', () => {
    const { container } = render(
      <Conversation resetKey="room-a:0" stickKey="m1">
        <ConversationContent>
          <div>Message</div>
        </ConversationContent>
        <ConversationScrollButton label="回到底部" />
        <ConversationFooter>
          <div>Composer</div>
        </ConversationFooter>
      </Conversation>,
    );

    const scrollEl = container.querySelector('.overflow-y-auto') as HTMLElement;
    const footerEl = container.querySelector('[data-slot="conversation-footer"]') as HTMLElement;
    const contentEl = scrollEl.firstElementChild as HTMLElement;

    Object.defineProperty(footerEl, 'offsetHeight', { configurable: true, value: 120 });
    footerEl.getBoundingClientRect = () =>
      ({
        height: 120,
        width: 700,
        top: 0,
        left: 0,
        right: 700,
        bottom: 120,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    act(() => {
      MockResizeObserver.instances.forEach((ro) => ro.trigger());
    });

    expect(contentEl.style.paddingBottom).toBe('132px');

    const metrics = mockScrollMetrics(scrollEl, {
      scrollHeight: 1600,
      clientHeight: 400,
      scrollTop: 1200,
    });
    fireEvent.scroll(scrollEl);
    metrics.setMetrics({ scrollTop: 200 });
    fireEvent.scroll(scrollEl);

    const scrollBtn = screen.getByRole('button', { name: '回到底部' });
    expect(scrollBtn.style.bottom).toBe('130px');
  });
});
