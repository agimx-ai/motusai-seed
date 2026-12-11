// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SeedI18nProvider } from '../i18n';
import { OrganizationDebugSettingsPage } from './OrganizationDebugSettingsPage';

beforeEach(() => {
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false;
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {};
  vi.stubGlobal('motusSeed', {
    snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }),
    subscribe: () => () => {},
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ORGS = [
  { id: 'org-a', name: 'AGIMX' },
  { id: 'org-b', name: '中研' },
];

describe('OrganizationDebugSettingsPage', () => {
  it('renders default view when no organization is selected and switches organizations from Select', async () => {
    const user = userEvent.setup();
    const onSelectOrganization = vi.fn();
    const onRefreshOrganizations = vi.fn();

    render(
      <SeedI18nProvider>
        <OrganizationDebugSettingsPage
          organizations={ORGS}
          activeOrganizationId={null}
          onSelectOrganization={onSelectOrganization}
          onRefreshOrganizations={onRefreshOrganizations}
        />
      </SeedI18nProvider>,
    );

    expect(screen.getByText('默认视角')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '退出调试' })).toBeNull();

    await user.click(screen.getByRole('combobox', { name: '当前组织' }));
    await user.click(screen.getByRole('option', { name: '中研' }));
    expect(onSelectOrganization).toHaveBeenCalledWith('org-b');

    fireEvent.click(screen.getByRole('button', { name: '刷新组织列表' }));
    expect(onRefreshOrganizations).toHaveBeenCalledTimes(1);
  });

  it('shows isolation status and allows exiting back to default view when an organization is active', async () => {
    const user = userEvent.setup();
    const onSelectOrganization = vi.fn();

    render(
      <SeedI18nProvider>
        <OrganizationDebugSettingsPage
          organizations={ORGS}
          activeOrganizationId="org-b"
          onSelectOrganization={onSelectOrganization}
          onRefreshOrganizations={() => undefined}
        />
      </SeedI18nProvider>,
    );

    expect(screen.getByText(/已切换至「中研」/)).toBeTruthy();
    expect(screen.getByText(/仅作用于「中研」/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '退出调试' }));
    expect(onSelectOrganization).toHaveBeenCalledWith(null);

    await user.click(screen.getByRole('combobox', { name: '当前组织' }));
    await user.click(screen.getByRole('option', { name: '默认视角' }));
    expect(onSelectOrganization).toHaveBeenCalledWith(null);
  });
});
