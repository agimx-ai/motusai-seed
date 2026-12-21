import { MessagesSquare } from 'lucide-react';
import { UserAvatar } from '../../components/UserAvatar';
import { WorkbenchCopilotAvatar } from '../workbench/WorkbenchAssistantIcon';

export type WorkmateGroupAvatarItem = {
  id: string;
  kind: 'user' | 'workbench';
  name: string;
  avatarUrl?: string;
  icon?: string;
};

export type GroupAvatarGridMode = '0' | '1' | '4' | '9';

export function splitGroupAvatarRows<T>(items: readonly T[]): {
  mode: GroupAvatarGridMode;
  rows: T[][];
} {
  const capped = items.slice(0, 9);
  const count = capped.length;
  if (count === 0) return { mode: '0', rows: [] };
  if (count === 1) return { mode: '1', rows: [capped] };
  if (count === 2) return { mode: '4', rows: [capped] };
  if (count === 3) return { mode: '4', rows: [capped.slice(0, 1), capped.slice(1, 3)] };
  if (count === 4) return { mode: '4', rows: [capped.slice(0, 2), capped.slice(2, 4)] };
  if (count === 5) return { mode: '9', rows: [capped.slice(0, 2), capped.slice(2, 5)] };
  if (count === 6) return { mode: '9', rows: [capped.slice(0, 3), capped.slice(3, 6)] };
  if (count === 7) {
    return { mode: '9', rows: [capped.slice(0, 1), capped.slice(1, 4), capped.slice(4, 7)] };
  }
  if (count === 8) {
    return { mode: '9', rows: [capped.slice(0, 2), capped.slice(2, 5), capped.slice(5, 8)] };
  }
  return { mode: '9', rows: [capped.slice(0, 3), capped.slice(3, 6), capped.slice(6, 9)] };
}

const SIZE_SPEC = {
  md: {
    box: 'h-10 w-10 rounded-[10px]',
    multiPad: 'p-[2px]',
    gap4: 'gap-[2px]',
    gap9: 'gap-[1.5px]',
    tile1: 'h-10 w-10 rounded-[10px]',
    tile4: 'h-[17px] w-[17px] rounded-[4px]',
    tile9: 'h-[11px] w-[11px] rounded-[2.5px]',
    wbIcon1: { size: 19, cls: 'h-[19px] w-[19px]' },
    wbIcon4: { size: 11, cls: 'h-[11px] w-[11px]' },
    wbIcon9: { size: 8, cls: 'h-[8px] w-[8px]' },
    text1: 'text-[14px]',
    text4: 'text-[8.5px]',
    text9: 'text-[6.5px]',
  },
  sm: {
    box: 'h-[34px] w-[34px] rounded-[9px]',
    multiPad: 'p-[2px]',
    gap4: 'gap-[2px]',
    gap9: 'gap-[1px]',
    tile1: 'h-[34px] w-[34px] rounded-[9px]',
    tile4: 'h-[14px] w-[14px] rounded-[3.5px]',
    tile9: 'h-[9.33px] w-[9.33px] rounded-[2px]',
    wbIcon1: { size: 16, cls: 'h-[16px] w-[16px]' },
    wbIcon4: { size: 9.5, cls: 'h-[9.5px] w-[9.5px]' },
    wbIcon9: { size: 7, cls: 'h-[7px] w-[7px]' },
    text1: 'text-[12px]',
    text4: 'text-[7.5px]',
    text9: 'text-[6px]',
  },
} as const;

export function WorkmateGroupAvatar({
  items,
  size = 'md',
  className = '',
}: {
  items: readonly WorkmateGroupAvatarItem[];
  size?: 'sm' | 'md';
  className?: string;
}) {
  const spec = SIZE_SPEC[size];
  const { mode, rows } = splitGroupAvatarRows(items);

  if (mode === '0') {
    return (
      <div
        data-slot="workmate-group-avatar"
        data-grid="0"
        aria-hidden="true"
        className={`grid shrink-0 place-items-center bg-black/[0.05] text-muted-foreground ring-1 ring-inset ring-black/[0.05] dark:bg-white/[0.08] dark:ring-white/[0.08] ${spec.box} ${className}`}
      >
        <MessagesSquare size={size === 'md' ? 17 : 15} strokeWidth={1.8} />
      </div>
    );
  }

  if (mode === '1') {
    const item = rows[0]![0]!;
    if (item.kind === 'workbench') {
      return (
        <div
          data-slot="workmate-group-avatar"
          data-grid="1"
          aria-hidden="true"
          className={`grid shrink-0 place-items-center bg-background text-foreground/85 ring-1 ring-inset ring-black/[0.07] dark:bg-white/[0.09] dark:ring-white/[0.1] ${spec.tile1} ${className}`}
        >
          <WorkbenchCopilotAvatar
            icon={item.icon}
            size={spec.wbIcon1.size}
            className={`${spec.wbIcon1.cls} shrink-0`}
          />
        </div>
      );
    }
    return (
      <div
        data-slot="workmate-group-avatar"
        data-grid="1"
        aria-hidden="true"
        className={`shrink-0 overflow-hidden ring-1 ring-inset ring-black/[0.06] dark:ring-white/[0.08] ${spec.tile1} ${className}`}
      >
        <UserAvatar
          name={item.name}
          imageUrl={item.avatarUrl}
          className={`grid h-full w-full place-items-center overflow-hidden bg-muted font-medium text-foreground ${spec.text1}`}
        />
      </div>
    );
  }

  const isNine = mode === '9';
  const gapCls = isNine ? spec.gap9 : spec.gap4;
  const tileCls = isNine ? spec.tile9 : spec.tile4;
  const wbIcon = isNine ? spec.wbIcon9 : spec.wbIcon4;
  const textCls = isNine ? spec.text9 : spec.text4;

  return (
    <div
      data-slot="workmate-group-avatar"
      data-grid={mode}
      aria-hidden="true"
      className={`flex shrink-0 flex-col items-center justify-center overflow-hidden bg-black/[0.055] ring-1 ring-inset ring-black/[0.05] dark:bg-white/[0.08] dark:ring-white/[0.08] ${spec.box} ${spec.multiPad} ${gapCls} ${className}`}
    >
      {rows.map((row, rowIdx) => (
        <div
          key={rowIdx}
          data-slot="workmate-group-avatar-row"
          className={`flex items-center justify-center ${gapCls}`}
        >
          {row.map((item) =>
            item.kind === 'workbench' ? (
              <span
                key={item.id}
                data-slot="workmate-group-avatar-tile"
                data-kind="workbench"
                className={`grid shrink-0 place-items-center bg-background text-foreground/85 shadow-[0_0.5px_1px_rgba(0,0,0,0.06)] dark:bg-white/[0.14] dark:text-foreground ${tileCls}`}
              >
                <WorkbenchCopilotAvatar
                  icon={item.icon}
                  size={wbIcon.size}
                  className={`${wbIcon.cls} shrink-0`}
                />
              </span>
            ) : (
              <span
                key={item.id}
                data-slot="workmate-group-avatar-tile"
                data-kind="user"
                className={`shrink-0 overflow-hidden bg-muted ${tileCls}`}
              >
                <UserAvatar
                  name={item.name}
                  imageUrl={item.avatarUrl}
                  className={`grid h-full w-full place-items-center overflow-hidden font-medium leading-none text-foreground ${textCls}`}
                />
              </span>
            ),
          )}
        </div>
      ))}
    </div>
  );
}
