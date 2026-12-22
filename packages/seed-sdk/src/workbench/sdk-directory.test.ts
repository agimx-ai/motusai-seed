// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getOrgDirectory,
  resetWorkbenchSdkRuntimeStateForTest,
  setWorkbenchBridgeTransport,
  useOrgDirectory,
} from './sdk';
import { MemberPicker } from './ui';
import type { WorkbenchOrgMember } from './contracts';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const edgeDirectoryPayload = {
  organization_name: '一厂 Edge',
  current_user_id: 'emp-1',
  departments: [
    {
      id: 'dept-root',
      parent_id: null,
      name: '制造中心',
      full_path: '制造中心',
      members: [
        {
          id: 'emp-1',
          username: 'zhangsan',
          display_name: '张三',
          department: '制造中心',
          role: 'admin',
          email: 'secret@example.test',
        },
      ],
    },
    {
      id: 'dept-sub',
      parent_id: 'dept-root',
      name: '质检组',
      full_path: '制造中心/质检组',
      members: [
        {
          id: 'emp-1',
          username: 'zhangsan',
          display_name: '张三',
          department: '制造中心',
          role: 'admin',
        },
        {
          id: 'emp-2',
          username: 'lisi',
          display_name: '李四',
          department: '质检组',
          role: 'member',
        },
      ],
    },
  ],
  unassigned_members: [
    {
      id: 'emp-3',
      username: 'wangwu',
      display_name: '王五',
      department: '',
      role: 'member',
    },
  ],
};

describe('Workbench org directory SDK and MemberPicker', () => {
  afterEach(() => {
    resetWorkbenchSdkRuntimeStateForTest();
    setWorkbenchBridgeTransport(null);
  });

  it('normalizes snake_case directory, strips non-public fields, deduplicates members, caches and refreshes', async () => {
    const transport = vi.fn().mockResolvedValue(edgeDirectoryPayload);
    setWorkbenchBridgeTransport(transport);

    const [a, b] = await Promise.all([getOrgDirectory(), getOrgDirectory()]);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith({ type: 'org.directory' });
    expect(a).toEqual(b);
    expect(a?.organizationName).toBe('一厂 Edge');
    expect(a?.currentUserId).toBe('emp-1');
    expect(a?.members).toHaveLength(3);
    expect(a?.members.map((m) => m.id)).toEqual(['emp-1', 'emp-2', 'emp-3']);
    expect(a?.members[0]).not.toHaveProperty('email');

    await getOrgDirectory();
    expect(transport).toHaveBeenCalledTimes(1);

    await getOrgDirectory({ forceRefresh: true });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('returns null in personal mode or anonymous public links and caches null', async () => {
    const transport = vi.fn().mockResolvedValue(null);
    setWorkbenchBridgeTransport(transport);

    await expect(getOrgDirectory()).resolves.toBeNull();
    await expect(getOrgDirectory()).resolves.toBeNull();
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('loads via useOrgDirectory and respects enabled: false', async () => {
    const transport = vi.fn().mockResolvedValue(edgeDirectoryPayload);
    setWorkbenchBridgeTransport(transport);

    function Probe({ enabled }: { enabled: boolean }) {
      const { members, departments, loading } = useOrgDirectory({ enabled });
      return React.createElement('div', null, `${loading ? 'loading' : 'ready'}:${members.length}:${departments.length}`);
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(React.createElement(Probe, { enabled: false }));
      });
      expect(host.textContent).toBe('ready:0:0');
      expect(transport).not.toHaveBeenCalled();

      await act(async () => {
        root.render(React.createElement(Probe, { enabled: true }));
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(host.textContent).toBe('ready:3:2');
      expect(transport).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('supports single/multi selection, department filtering, historical fallback, and explicit members in MemberPicker', async () => {
    const transport = vi.fn().mockResolvedValue(edgeDirectoryPayload);
    setWorkbenchBridgeTransport(transport);

    const onSingleChange = vi.fn();
    const onMultiChange = vi.fn();
    const explicitMembers: WorkbenchOrgMember[] = [
      { id: 'emp-1', username: 'zhangsan', displayName: '张三', department: '制造中心', role: 'admin' },
      { id: 'emp-2', username: 'lisi', displayName: '李四', department: '质检组', role: 'member' },
    ];

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      // Explicit members should not hit org.directory bridge
      await act(async () => {
        root.render(
          React.createElement(MemberPicker, {
            members: explicitMembers,
            value: 'legacy-emp-999',
            onValueChange: onSingleChange,
          }),
        );
      });
      expect(transport).not.toHaveBeenCalled();
      expect(host.textContent).toContain('legacy-emp-999');

      // Open dropdown and pick 张三
      const trigger = host.querySelector('button[role="combobox"]') as HTMLButtonElement;
      await act(async () => {
        trigger.click();
      });
      const options = Array.from(document.body.querySelectorAll('[role="option"]'));
      const zhangsanOpt = options.find((el) => el.textContent?.includes('张三')) as HTMLElement;
      expect(zhangsanOpt).toBeTruthy();
      await act(async () => {
        zhangsanOpt.click();
      });
      expect(onSingleChange).toHaveBeenCalledWith('emp-1', explicitMembers[0]);

      // Multi-select + auto-loading with department subtree filter
      await act(async () => {
        root.render(
          React.createElement(MemberPicker, {
            multiple: true,
            department: '制造中心',
            value: ['emp-1'],
            onValueChange: onMultiChange,
          }),
        );
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(transport).toHaveBeenCalledTimes(1);
      const multiTrigger = host.querySelector('button[role="combobox"]') as HTMLButtonElement;
      await act(async () => {
        multiTrigger.click();
      });
      const multiOptions = Array.from(document.body.querySelectorAll('[role="option"]'));
      expect(multiOptions.some((el) => el.textContent?.includes('张三 (我)'))).toBe(true);
      expect(multiOptions.some((el) => el.textContent?.includes('李四'))).toBe(true);
      expect(multiOptions.some((el) => el.textContent?.includes('王五'))).toBe(false);

      const lisiOpt = multiOptions.find((el) => el.textContent?.includes('李四')) as HTMLElement;
      await act(async () => {
        lisiOpt.click();
      });
      expect(onMultiChange).toHaveBeenCalledWith(
        ['emp-1', 'emp-2'],
        expect.arrayContaining([
          expect.objectContaining({ id: 'emp-1' }),
          expect.objectContaining({ id: 'emp-2' }),
        ]),
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});
