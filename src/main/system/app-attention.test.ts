import { describe, expect, it, vi } from 'vitest';
import { AppAttentionController } from './app-attention';

describe('AppAttentionController', () => {
  it('manages macOS Dock badges and informational bounces without duplicates', () => {
    const setDockBadge = vi.fn();
    const bounceDock = vi.fn();
    const flashWindowFrame = vi.fn();
    const controller = new AppAttentionController({
      platform: 'darwin',
      setDockBadge,
      bounceDock,
      flashWindowFrame,
    });

    controller.setBadgeCount(0);
    expect(setDockBadge).not.toHaveBeenCalled();

    controller.setBadgeCount(3);
    controller.setBadgeCount(3);
    controller.setBadgeCount(120);
    controller.setBadgeCount(-5);
    expect(setDockBadge).toHaveBeenNthCalledWith(1, '3');
    expect(setDockBadge).toHaveBeenNthCalledWith(2, '99+');
    expect(setDockBadge).toHaveBeenNthCalledWith(3, '');
    expect(setDockBadge).toHaveBeenCalledTimes(3);

    controller.requestAttention();
    expect(bounceDock).toHaveBeenCalledTimes(1);
    expect(bounceDock).toHaveBeenCalledWith('informational');
    expect(flashWindowFrame).not.toHaveBeenCalled();

    controller.clearAttention();
    expect(flashWindowFrame).not.toHaveBeenCalled();

    controller.setBadgeCount(2);
    controller.reset();
    expect(setDockBadge).toHaveBeenLastCalledWith('');
  });

  it('manages Windows taskbar badge count and frame flash lifecycle cleared on focus', () => {
    const setAppBadgeCount = vi.fn();
    const flashWindowFrame = vi.fn();
    const bounceDock = vi.fn();
    const controller = new AppAttentionController({
      platform: 'win32',
      setAppBadgeCount,
      flashWindowFrame,
      bounceDock,
    });

    controller.setBadgeCount(2);
    expect(setAppBadgeCount).toHaveBeenCalledWith(2);

    controller.requestAttention();
    expect(flashWindowFrame).toHaveBeenCalledWith(true);
    expect(bounceDock).not.toHaveBeenCalled();

    controller.clearAttention();
    controller.clearAttention();
    expect(flashWindowFrame).toHaveBeenCalledWith(false);
    expect(flashWindowFrame).toHaveBeenCalledTimes(2);

    controller.requestAttention();
    controller.reset();
    expect(setAppBadgeCount).toHaveBeenLastCalledWith(0);
    expect(flashWindowFrame).toHaveBeenLastCalledWith(false);
  });

  it('updates Linux badge count without throwing on requestAttention', () => {
    const setAppBadgeCount = vi.fn();
    const controller = new AppAttentionController({
      platform: 'linux',
      setAppBadgeCount,
    });

    controller.setBadgeCount(4);
    expect(setAppBadgeCount).toHaveBeenCalledWith(4);
    expect(() => controller.requestAttention()).not.toThrow();
    expect(() => controller.clearAttention()).not.toThrow();
  });

  it('forwards OS callback failures to onError without throwing', () => {
    const onError = vi.fn();
    const controller = new AppAttentionController({
      platform: 'darwin',
      setDockBadge: () => {
        throw new Error('dock unavailable');
      },
      bounceDock: () => {
        throw new Error('bounce failed');
      },
      onError,
    });

    expect(() => controller.setBadgeCount(1)).not.toThrow();
    expect(() => controller.requestAttention()).not.toThrow();
    expect(onError).toHaveBeenCalledWith('dock unavailable');
    expect(onError).toHaveBeenCalledWith('bounce failed');
  });
});
