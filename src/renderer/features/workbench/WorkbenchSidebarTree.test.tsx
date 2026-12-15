// @vitest-environment jsdom
import { cleanup, render, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkbenchManifestAppEntry } from '@motus-ai/seed-sdk/workbench/contracts';
import { buildWorkbenchSidebarTree } from '../../../shared/workbench-tree';
import { seedI18nResources } from '../../i18n/resources';
import { WorkbenchSidebarTree } from './WorkbenchSidebarTree';

afterEach(cleanup);

function makeApps(): WorkbenchManifestAppEntry[] {
  return [
    {
      id: 'app-shared-pinned',
      name: '中研销货对账协作台',
      description: '',
      icon: 'clipboard-check',
      order: 0,
      pinned: true,
      updatedAt: '2026-12-15T10:00:00.000Z',
      cloud: {
        workbenchId: 'wb-shared-1',
        dataSpaceId: 'ds-1',
        role: 'shared',
        permission: 'allow_fork',
        dataAccess: 'read_write',
        headSeq: 7,
        isFork: false,
        ownerDisplayName: '陈思婷',
      },
    },
    {
      id: 'app-shared-no-owner',
      name: 'EPL 排产',
      description: '',
      icon: 'calendar',
      order: 1,
      pinned: false,
      updatedAt: '2026-12-15T09:00:00.000Z',
      cloud: {
        workbenchId: 'wb-shared-2',
        dataSpaceId: 'ds-2',
        role: 'shared',
        permission: 'view_only',
        dataAccess: 'read',
        headSeq: 3,
        isFork: false,
      },
    },
    {
      id: 'app-owned-fork',
      name: '中研销货对账协作台（杜志军版）',
      description: '',
      icon: 'clipboard-check',
      order: 2,
      pinned: false,
      updatedAt: '2026-12-15T08:00:00.000Z',
      cloud: {
        workbenchId: 'wb-fork-1',
        dataSpaceId: 'ds-1',
        role: 'owner',
        permission: 'owner',
        dataAccess: 'read_write',
        headSeq: 1,
        isFork: true,
        upstreamWorkbenchId: 'wb-shared-1',
      },
    },
    {
      id: 'app-local-only',
      name: '本地临时工具',
      description: '',
      icon: 'sparkles',
      order: 3,
      pinned: false,
      updatedAt: '2026-12-15T07:00:00.000Z',
    },
  ];
}

function renderSidebarTree(locale: 'zh-CN' | 'en-US') {
  const i18n = i18next.createInstance();
  void i18n.init({ lng: locale, defaultNS: 'app', resources: seedI18nResources, initAsync: false });
  const apps = makeApps();
  const tree = buildWorkbenchSidebarTree({
    folders: [],
    apps,
    sortMode: 'manual',
    searchQuery: '',
    locale,
  });

  return render(
    <I18nextProvider i18n={i18n}>
      <WorkbenchSidebarTree
        tree={tree}
        folders={[]}
        apps={apps}
        activeAppId="app-owned-fork"
        creatingNew={false}
        view="workbench"
        sortMode="manual"
        searchActive={false}
        mountedAppIds={[]}
        runningAppIds={[]}
        pendingAskAppIds={[]}
        collapsedFolderIds={new Set()}
        newFolderDraft={null}
        dragItem={null}
        rootDropActive={false}
        renderAppIcon={() => <span data-testid="app-icon" />}
        onSelectApp={vi.fn()}
        onToggleFolderCollapse={vi.fn()}
        onExpandFolder={vi.fn()}
        onCommitNewFolder={vi.fn()}
        onCancelNewFolder={vi.fn()}
        onStartNewSubfolder={vi.fn()}
        onRenameFolder={vi.fn()}
        onDeleteFolder={vi.fn()}
        onMoveFolderToRoot={vi.fn()}
        onMoveAppToFolder={vi.fn()}
        onReorder={vi.fn()}
        onDragItemChange={vi.fn()}
        onRootDropActiveChange={vi.fn()}
      />
    </I18nextProvider>,
  );
}

describe('WorkbenchSidebarTree shared indicator', () => {
  it('shows trailing Users icon only for shared workbenches alongside Pin icon in zh-CN', () => {
    const { container } = renderSidebarTree('zh-CN');

    const sharedPinnedRow = container.querySelector('[data-workbench-app-id="app-shared-pinned"]') as HTMLElement;
    expect(sharedPinnedRow).toBeTruthy();
    const sharedPinnedIcon = sharedPinnedRow.querySelector('[data-workbench-shared-icon="true"]') as HTMLElement;
    expect(sharedPinnedIcon).toBeTruthy();
    expect(sharedPinnedIcon.getAttribute('title')).toBe('由 陈思婷 分享');
    expect(sharedPinnedIcon.getAttribute('aria-label')).toBe('由 陈思婷 分享');
    expect(within(sharedPinnedRow).getByLabelText('已置顶')).toBeTruthy();

    const sharedNoOwnerRow = container.querySelector('[data-workbench-app-id="app-shared-no-owner"]') as HTMLElement;
    expect(sharedNoOwnerRow).toBeTruthy();
    const fallbackIcon = sharedNoOwnerRow.querySelector('[data-workbench-shared-icon="true"]') as HTMLElement;
    expect(fallbackIcon).toBeTruthy();
    expect(fallbackIcon.getAttribute('title')).toBe('同事分享的工作台');

    const ownedForkRow = container.querySelector('[data-workbench-app-id="app-owned-fork"]') as HTMLElement;
    expect(ownedForkRow).toBeTruthy();
    expect(ownedForkRow.querySelector('[data-workbench-shared-icon="true"]')).toBeNull();

    const localRow = container.querySelector('[data-workbench-app-id="app-local-only"]') as HTMLElement;
    expect(localRow).toBeTruthy();
    expect(localRow.querySelector('[data-workbench-shared-icon="true"]')).toBeNull();
  });

  it('localizes shared indicator labels in en-US', () => {
    const { container } = renderSidebarTree('en-US');

    const sharedPinnedRow = container.querySelector('[data-workbench-app-id="app-shared-pinned"]') as HTMLElement;
    const sharedIcon = sharedPinnedRow.querySelector('[data-workbench-shared-icon="true"]') as HTMLElement;
    expect(sharedIcon.getAttribute('title')).toBe('Shared by 陈思婷');
    expect(within(sharedPinnedRow).getByLabelText('Pinned')).toBeTruthy();

    const sharedNoOwnerRow = container.querySelector('[data-workbench-app-id="app-shared-no-owner"]') as HTMLElement;
    const fallbackIcon = sharedNoOwnerRow.querySelector('[data-workbench-shared-icon="true"]') as HTMLElement;
    expect(fallbackIcon.getAttribute('title')).toBe('Shared by a colleague');
  });
});
