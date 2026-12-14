import { Building2, Check, ChevronDown, ChevronRight, Folder, Loader2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, SearchInput } from '@motus-ai/seed-sdk/react';

export type OrgDirectoryMember = {
  id: string;
  username: string;
  display_name: string;
  department: string;
  role: string;
};

export type OrgDirectory = {
  organization_name: string;
  current_user_id: string;
  departments: Array<{
    name: string;
    members: OrgDirectoryMember[];
  }>;
  unassigned_members: OrgDirectoryMember[];
};

type WorkbenchScopePickerProps = {
  directory: OrgDirectory | null;
  organizationName?: string | null;
  loading: boolean;
  initialDepartments: string[];
  initialUserIds: string[];
  allowSelectSelf?: boolean;
  saving: boolean;
  onCancel: () => void;
  onConfirm: (selection: { departments: string[]; userIds: string[] }) => void;
};

const AVATAR_TONES = [
  'bg-blue-500/15 text-blue-600 dark:text-blue-400',
  'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  'bg-violet-500/15 text-violet-600 dark:text-violet-400',
  'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  'bg-rose-500/15 text-rose-600 dark:text-rose-400',
  'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400',
];

function avatarTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length]!;
}

function avatarInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  return trimmed.slice(0, 1).toUpperCase();
}

function CheckboxBox({
  checked,
  disabled,
}: {
  checked: boolean;
  disabled?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={`grid h-4 w-4 shrink-0 place-items-center rounded-[4px] border transition-colors ${
        checked
          ? disabled
            ? 'border-muted-foreground/35 bg-muted-foreground/35 text-background'
            : 'border-primary bg-primary text-primary-foreground'
          : 'border-input bg-background'
      }`}
    >
      {checked && <Check size={11} strokeWidth={2.6} />}
    </span>
  );
}

export function WorkbenchScopePicker({
  directory,
  organizationName,
  loading,
  initialDepartments,
  initialUserIds,
  allowSelectSelf = false,
  saving,
  onCancel,
  onConfirm,
}: WorkbenchScopePickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [selectedDepartments, setSelectedDepartments] = useState<string[]>(initialDepartments);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>(initialUserIds);
  const [expandedDepts, setExpandedDepts] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSelectedDepartments(initialDepartments);
    setSelectedUserIds(initialUserIds);
  }, [initialDepartments, initialUserIds]);

  useEffect(() => {
    if (!directory) return;
    // Default-expand departments that contain initially selected users or the first department
    const next: Record<string, boolean> = {};
    const initialUserSet = new Set(initialUserIds);
    for (const dept of directory.departments) {
      if (dept.members.some((m) => initialUserSet.has(m.id))) {
        next[dept.name] = true;
      }
    }
    if (Object.keys(next).length === 0 && directory.departments[0]) {
      next[directory.departments[0].name] = true;
    }
    setExpandedDepts((prev) => ({ ...next, ...prev }));
  }, [directory, initialUserIds]);

  const memberById = useMemo(() => {
    const map = new Map<string, OrgDirectoryMember>();
    if (!directory) return map;
    for (const m of directory.unassigned_members) map.set(m.id, m);
    for (const d of directory.departments) {
      for (const m of d.members) map.set(m.id, m);
    }
    return map;
  }, [directory]);

  const deptSet = useMemo(() => new Set(selectedDepartments), [selectedDepartments]);
  const userSet = useMemo(() => new Set(selectedUserIds), [selectedUserIds]);
  const trimmedQuery = query.trim().toLowerCase();

  const filteredUnassigned = useMemo(() => {
    if (!directory) return [];
    if (!trimmedQuery) return directory.unassigned_members;
    return directory.unassigned_members.filter(
      (m) =>
        m.display_name.toLowerCase().includes(trimmedQuery) ||
        m.username.toLowerCase().includes(trimmedQuery),
    );
  }, [directory, trimmedQuery]);

  const filteredDepartments = useMemo(() => {
    if (!directory) return [];
    if (!trimmedQuery) return directory.departments;
    const out: Array<{ name: string; members: OrgDirectoryMember[] }> = [];
    for (const dept of directory.departments) {
      const deptMatches = dept.name.toLowerCase().includes(trimmedQuery);
      const matchedMembers = deptMatches
        ? dept.members
        : dept.members.filter(
            (m) =>
              m.display_name.toLowerCase().includes(trimmedQuery) ||
              m.username.toLowerCase().includes(trimmedQuery),
          );
      if (deptMatches || matchedMembers.length > 0) {
        out.push({ name: dept.name, members: matchedMembers });
      }
    }
    return out;
  }, [directory, trimmedQuery]);

  const toggleDepartment = (deptName: string) => {
    setSelectedDepartments((prev) => {
      if (prev.includes(deptName)) {
        return prev.filter((d) => d !== deptName);
      }
      // Remove redundant individual users who belong to this newly selected department
      const dept = directory?.departments.find((d) => d.name === deptName);
      if (dept) {
        const deptMemberIds = new Set(dept.members.map((m) => m.id));
        setSelectedUserIds((uPrev) => uPrev.filter((id) => !deptMemberIds.has(id)));
      }
      return [...prev, deptName];
    });
  };

  const toggleUser = (member: OrgDirectoryMember) => {
    if (!allowSelectSelf && member.id === directory?.current_user_id) return;
    if (member.department && deptSet.has(member.department)) return;
    setSelectedUserIds((prev) =>
      prev.includes(member.id) ? prev.filter((id) => id !== member.id) : [...prev, member.id],
    );
  };

  const toggleExpand = (deptName: string) => {
    setExpandedDepts((prev) => ({ ...prev, [deptName]: !prev[deptName] }));
  };

  const totalSelected = selectedDepartments.length + selectedUserIds.length;

  return (
    <div className="grid h-[392px] grid-cols-[1.15fr_1fr] overflow-hidden rounded-b-[14px] text-xs">
      {/* Left Pane: Search + Collapsible Org/Department/Member Tree */}
      <div className="flex min-h-0 flex-col border-r border-border/70 bg-muted/30">
        <div className="p-2.5 pb-2">
          <SearchInput
            value={query}
            onChange={setQuery}
            size="sm"
            placeholder={t('workbench.scopePicker.searchPlaceholder', '搜索成员或部门')}
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2.5">
          {loading ? (
            <div className="flex h-full items-center justify-center gap-1.5 text-muted-foreground">
              <Loader2 size={14} className="animate-spin" />
              <span>{t('workbench.scopePicker.loadingDirectory', '加载企业通讯录…')}</span>
            </div>
          ) : !directory ? (
            <div className="flex h-full items-center justify-center px-4 text-center text-muted-foreground">
              {t('workbench.scopePicker.loadFailed', '无法加载企业通讯录，请检查 Seed Edge 连接状态。')}
            </div>
          ) : (
            <div className="space-y-0.5">
              {/* Organization Root Header */}
              <div className="flex items-center gap-2 px-2 py-1.5 font-medium text-foreground">
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-[5px] bg-blue-500 text-white">
                  <Building2 size={12} />
                </span>
                <span className="truncate text-[12px]">
                  {organizationName?.trim() || directory.organization_name}
                </span>
              </div>

              {/* Top-level unassigned members (matches reference screenshot top rows) */}
              {filteredUnassigned.map((member) => {
                const isSelf = member.id === directory.current_user_id;
                const lockSelf = !allowSelectSelf && isSelf;
                const checked = lockSelf || userSet.has(member.id);
                return (
                  <button
                    key={member.id}
                    type="button"
                    disabled={lockSelf}
                    onClick={() => toggleUser(member)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                      checked && !lockSelf
                        ? 'bg-accent text-accent-foreground'
                        : 'text-foreground hover:bg-muted/80'
                    } ${lockSelf ? 'cursor-default opacity-75' : 'cursor-pointer'}`}
                  >
                    <CheckboxBox checked={checked} disabled={lockSelf} />
                    <span
                      className={`grid h-5 w-5 shrink-0 place-items-center rounded-[5px] text-[10px] font-semibold ${avatarTone(member.id)}`}
                    >
                      {avatarInitial(member.display_name)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[12px]">{member.display_name}</span>
                    {isSelf && (
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {t('workbench.scopePicker.meBadge', '我')}
                      </span>
                    )}
                  </button>
                );
              })}

              {/* Department tree nodes */}
              {filteredDepartments.map((dept) => {
                const isExpanded = trimmedQuery.length > 0 || Boolean(expandedDepts[dept.name]);
                const isDeptChecked = deptSet.has(dept.name);
                return (
                  <div key={dept.name} className="space-y-0.5">
                    <div
                      className={`flex items-center gap-1 rounded-lg px-2 py-1.5 transition-colors ${
                        isDeptChecked ? 'bg-accent' : 'hover:bg-muted/80'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleDepartment(dept.name)}
                        className="shrink-0 rounded p-0.5"
                        aria-label={t('workbench.scopePicker.selectDeptAria', {
                          name: dept.name,
                          defaultValue: `勾选部门 ${dept.name}`,
                        })}
                      >
                        <CheckboxBox checked={isDeptChecked} />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleExpand(dept.name)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        {isExpanded ? (
                          <ChevronDown size={12} className="shrink-0 text-muted-foreground" />
                        ) : (
                          <ChevronRight size={12} className="shrink-0 text-muted-foreground" />
                        )}
                        <Folder
                          size={14}
                          className="shrink-0 fill-blue-500/85 text-blue-500"
                        />
                        <span className="min-w-0 flex-1 truncate text-[12px] text-foreground">
                          {dept.name}
                        </span>
                        <span className="shrink-0 text-[10px] text-muted-foreground">
                          {dept.members.length}
                        </span>
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="space-y-0.5 pl-6">
                        {dept.members.map((member) => {
                          const isSelf = member.id === directory.current_user_id;
                          const lockSelf = !allowSelectSelf && isSelf;
                          const inherited = isDeptChecked;
                          const checked = lockSelf || inherited || userSet.has(member.id);
                          const disabled = lockSelf || inherited;
                          return (
                            <button
                              key={member.id}
                              type="button"
                              disabled={disabled}
                              onClick={() => toggleUser(member)}
                              className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                                checked && !disabled
                                  ? 'bg-accent text-accent-foreground'
                                  : 'text-foreground hover:bg-muted/80'
                              } ${disabled ? 'cursor-default opacity-75' : 'cursor-pointer'}`}
                            >
                              <CheckboxBox checked={checked} disabled={disabled} />
                              <span
                                className={`grid h-5 w-5 shrink-0 place-items-center rounded-[5px] text-[10px] font-semibold ${avatarTone(member.id)}`}
                              >
                                {avatarInitial(member.display_name)}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-[12px]">
                                {member.display_name}
                              </span>
                              {isSelf ? (
                                <span className="shrink-0 text-[10px] text-muted-foreground">
                                  {t('workbench.scopePicker.meBadge', '我')}
                                </span>
                              ) : inherited ? (
                                <span className="shrink-0 text-[10px] text-muted-foreground">
                                  {t('workbench.scopePicker.included', '已含')}
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              {filteredUnassigned.length === 0 && filteredDepartments.length === 0 && (
                <div className="py-8 text-center text-[11px] text-muted-foreground">
                  {t('workbench.scopePicker.noMatch', '未找到匹配的成员或部门')}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right Pane: Selected Scope List + Cancel / Confirm */}
      <div className="flex min-h-0 flex-col bg-card">
        <div className="flex items-center justify-between px-3.5 py-2.5">
          <span className="text-[12px] font-medium text-foreground">
            {t('workbench.scopePicker.selectedScope', '选择范围')}
          </span>
          <span className="text-[11px] text-muted-foreground">
            {t('workbench.scopePicker.selectedCount', {
              count: totalSelected,
              defaultValue: `已选择 ${totalSelected} 项`,
            })}
          </span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-2">
          {totalSelected === 0 ? (
            <div className="flex h-full items-center justify-center px-3 text-center text-[11px] text-muted-foreground">
              {t('workbench.scopePicker.emptyHint', '请从左侧勾选可查看的部门或具体成员')}
            </div>
          ) : (
            <div className="space-y-1">
              {selectedDepartments.map((deptName) => (
                <div
                  key={`dept:${deptName}`}
                  className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/60"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Folder size={14} className="shrink-0 fill-blue-500/85 text-blue-500" />
                    <span className="truncate text-[12px] text-foreground">{deptName}</span>
                    <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                      {t('workbench.scopePicker.deptTag', '部门')}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedDepartments((prev) => prev.filter((d) => d !== deptName))
                    }
                    className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label={t('workbench.scopePicker.removeDeptAria', {
                      name: deptName,
                      defaultValue: `移除部门 ${deptName}`,
                    })}
                  >
                    <X size={13} />
                  </button>
                </div>
              ))}

              {selectedUserIds.map((userId) => {
                const member = memberById.get(userId);
                const label = member?.display_name || userId;
                return (
                  <div
                    key={`user:${userId}`}
                    className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/60"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`grid h-5 w-5 shrink-0 place-items-center rounded-[5px] text-[10px] font-semibold ${avatarTone(userId)}`}
                      >
                        {avatarInitial(label)}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[12px] text-foreground">{label}</div>
                        {member?.department && (
                          <div className="truncate text-[10px] text-muted-foreground">
                            {member.department}
                          </div>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedUserIds((prev) => prev.filter((id) => id !== userId))
                      }
                      className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label={t('workbench.scopePicker.removeMemberAria', {
                        name: label,
                        defaultValue: `移除成员 ${label}`,
                      })}
                    >
                      <X size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 border-t border-border/60 p-3">
          <Button variant="outline" size="sm" disabled={saving} onClick={onCancel}>
            {t('workbench.scopePicker.cancel', '取消')}
          </Button>
          <Button
            size="sm"
            disabled={saving}
            onClick={() =>
              onConfirm({
                departments: selectedDepartments,
                userIds: selectedUserIds,
              })
            }
          >
            {saving && <Loader2 size={12} className="animate-spin" />}
            <span>{t('workbench.scopePicker.confirm', '确定')}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
