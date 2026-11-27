// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';

afterEach(cleanup);

describe('ConfirmDialog presentation', () => {
  function mount(icon?: ReactNode) {
    render(
      <ConfirmDialog
        open
        title="Title"
        icon={icon}
        confirmLabel="OK"
        cancelLabel="Cancel"
        onConfirm={() => {}}
        onCancel={() => {}}
      >
        Body
      </ConfirmDialog>,
    );
  }

  it('keeps the default icon when no icon is specified', () => {
    mount();
    expect(document.querySelector('.lucide-shield-check')).toBeTruthy();
  });

  it('renders a supplied icon instead of the default', () => {
    mount(<span>Custom icon</span>);
    expect(screen.getByText('Custom icon')).toBeTruthy();
    expect(document.querySelector('.lucide-shield-check')).toBeNull();
  });

  it('preserves the standard confirmation layout and actions', () => {
    mount();
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.className).toContain('max-w-[400px]');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'OK' })).toBeTruthy();
  });
});
