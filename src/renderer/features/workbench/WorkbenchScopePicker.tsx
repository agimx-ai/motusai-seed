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

export type OrgDirectoryDepartment = {
  id?: string;
  parent_id?: string | null;
  name: string;
  full_path?: string;
  member_count?: number;
  members: OrgDirectoryMember[];
};

export type OrgDirectory = {
  organization_name: string;
  current_user_id: string;
  departments: OrgDirectoryDepartment[];
  unassigned_members: OrgDirectoryMember[];
};

type DepartmentTreeNode = {
  key: string;
  id?: string;
  parentId: string | null;
  name: string;
  fullPath: string;
  members: OrgDirectoryMember[];
  children: DepartmentTreeNode[];
  ancestorKeys: Set<string>;
  descendantKeys: Set<string>;
  subtreeMemberIds: Set<string>;
};

type WorkbenchScopePickerProps = {
  directory: OrgDirectory | null;
  organizationName?: string | null;
  loading: boolean;
  initialDepartments: string[];
  initialUserIds: string[];
  allowSelectSelf?: boolean;
  allowSelectAllOrg?: boolean;
  initialAllOrg?: boolean;
  saving: boolean;
  onCancel: () => void;
  onConfirm: (selection: { allOrg?: boolean; departments: string[]; userIds: string[] }) => void;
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

function buildDepartmentTree(departments: OrgDirectoryDepartment[]): {
  roots: DepartmentTreeNode[];
  nodeByKey: Map<string, DepartmentTreeNode>;
  nodeByName: Map<string, DepartmentTreeNode>;
} {
  const nodeByKey = new Map<string, DepartmentTreeNode>();
  const nodeById = new Map<string, DepartmentTreeNode>();
  const nodeByName = new Map<string, DepartmentTreeNode>();
  const allNodes: DepartmentTreeNode[] = [];

  for (const dept of departments) {
    const id = typeof dept.id === 'string' && dept.id.trim() ? dept.id.trim() : undefined;
    const key = id || dept.name;
    const node: DepartmentTreeNode = {
      key,
      id,
      parentId: typeof dept.parent_id === 'string' && dept.parent_id.trim() ? dept.parent_id.trim() : null,
      name: dept.name,
      fullPath: typeof dept.full_path === 'string' && dept.full_path.trim() ? dept.full_path.trim() : dept.name,
      members: dept.members,
      children: [],
      ancestorKeys: new Set<string>(),
      descendantKeys: new Set<string>(),
      subtreeMemberIds: new Set<string>(),
    };
    allNodes.push(node);
    if (!nodeByKey.has(key)) nodeByKey.set(key, node);
    if (id && !nodeById.has(id)) nodeById.set(id, node);
    if (!nodeByName.has(dept.name)) nodeByName.set(dept.name, node);
  }

  const createsCycle = (node: DepartmentTreeNode, candidateParent: DepartmentTreeNode): boolean => {
    let cursor: DepartmentTreeNode | undefined = candidateParent;
    const visited = new Set<string>();
    while (cursor) {
      if (cursor.key === node.key) return true;
      if (visited.has(cursor.key)) return true;
      visited.add(cursor.key);
      cursor = cursor.parentId ? nodeById.get(cursor.parentId) : undefined;
    }
    return false;
  };

  const roots: DepartmentTreeNode[] = [];
  for (const node of allNodes) {
    const parent = node.parentId ? nodeById.get(node.parentId) : undefined;
    if (parent && !createsCycle(node, parent)) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const populateMetadata = (node: DepartmentTreeNode, ancestors: string[]): void => {
    node.ancestorKeys = new Set(ancestors);
    const nextAncestors = [...ancestors, node.key];
    for (const m of node.members) {
      node.subtreeMemberIds.add(m.id);
    }
    for (const child of node.children) {
      populateMetadata(child, nextAncestors);
      node.descendantKeys.add(child.key);
      for (const descKey of child.descendantKeys) {
        node.descendantKeys.add(descKey);
      }
      for (const memberId of child.subtreeMemberIds) {
        node.subtreeMemberIds.add(memberId);
      }
    }
  };

  for (const root of roots) {
    populateMetadata(root, []);
  }

  return { roots, nodeByKey, nodeByName };
}

function filterDepartmentTree(nodes: DepartmentTreeNode[], queryLower: string): DepartmentTreeNode[] {
  if (!queryLower) return nodes;
  const out: DepartmentTreeNode[] = [];
  for (const node of nodes) {
    const selfMatches =
      node.name.toLowerCase().includes(queryLower) ||
      node.fullPath.toLowerCase().includes(queryLower);
    if (selfMatches) {
      out.push(node);
      continue;
    }
    const matchedChildren = filterDepartmentTree(node.children, queryLower);
    const matchedMembers = node.members.filter(
      (m) =>
        m.display_name.toLowerCase().includes(queryLower) ||
        m.username.toLowerCase().includes(queryLower),
    );
    if (matchedChildren.length > 0 || matchedMembers.length > 0) {
      out.push({
        ...node,
        members: matchedMembers,
        children: matchedChildren,
      });
    }
  }
  return out;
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
  allowSelectAllOrg = false,
  initialAllOrg = false,
  saving,
  onCancel,
  onConfirm,
}: WorkbenchScopePickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [selectAllOrg, setSelectAllOrg] = useState(Boolean(allowSelectAllOrg && initialAllOrg));
  const [selectedDepartments, setSelectedDepartments] = useState<string[]>(initialDepartments);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>(initialUserIds);
  const [expandedDepts, setExpandedDepts] = useState<Record<string, boolean>>({});

  const { roots, nodeByKey, nodeByName } = useMemo(
    () => buildDepartmentTree(directory?.departments ?? []),
    [directory],
  );

  useEffect(() => {
    const normalized: string[] = [];
    const seen = new Set<string>();
    for (const raw of initialDepartments) {
      const resolvedKey = nodeByKey.has(raw) ? raw : nodeByName.get(raw)?.key ?? raw;
      if (!seen.has(resolvedKey)) {
        seen.add(resolvedKey);
        normalized.push(resolvedKey);
      }
    }
    setSelectAllOrg(Boolean(allowSelectAllOrg && initialAllOrg));
    setSelectedDepartments(normalized);
    setSelectedUserIds(initialUserIds);
  }, [allowSelectAllOrg, initialAllOrg, initialDepartments, initialUserIds, nodeByKey, nodeByName]);

  useEffect(() => {
    if (!directory) return;
    const next: Record<string, boolean> = {};
    const initialUserSet = new Set(initialUserIds);

    for (const rawDept of initialDepartments) {
      const node = nodeByKey.get(rawDept) ?? nodeByName.get(rawDept);
      if (!node) continue;
      for (const ancestorKey of node.ancestorKeys) {
        next[ancestorKey] = true;
      }
    }

    for (const node of nodeByKey.values()) {
      if (node.members.some((m) => initialUserSet.has(m.id))) {
        next[node.key] = true;
        for (const ancestorKey of node.ancestorKeys) {
          next[ancestorKey] = true;
        }
      }
    }

    if (Object.keys(next).length === 0) {
      const parentRoots = roots.filter((r) => r.children.length > 0);
      if (parentRoots.length > 0) {
        for (const root of parentRoots) {
          next[root.key] = true;
        }
      } else if (roots[0]) {
        next[roots[0].key] = true;
      }
    }

    setExpandedDepts((prev) => ({ ...next, ...prev }));
  }, [directory, initialDepartments, initialUserIds, nodeByKey, nodeByName, roots]);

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

  const filteredTree = useMemo(
    () => filterDepartmentTree(roots, trimmedQuery),
    [roots, trimmedQuery],
  );

  const isDeptInherited = (node: DepartmentTreeNode): boolean => {
    if (allowSelectAllOrg && selectAllOrg) return true;
    for (const ancestorKey of node.ancestorKeys) {
      if (deptSet.has(ancestorKey)) return true;
    }
    return false;
  };

  const isMemberInherited = (member: OrgDirectoryMember): boolean => {
    if (allowSelectAllOrg && selectAllOrg) return true;
    for (const selectedKey of selectedDepartments) {
      const node = nodeByKey.get(selectedKey) ?? nodeByName.get(selectedKey);
      if (node) {
        if (node.subtreeMemberIds.has(member.id)) return true;
      } else if (member.department && selectedKey === member.department) {
        return true;
      }
    }
    return false;
  };

  const toggleAllOrg = () => {
    if (!allowSelectAllOrg) return;
    setSelectAllOrg((prev) => {
      const next = !prev;
      if (next) {
        setSelectedDepartments([]);
        setSelectedUserIds([]);
      }
      return next;
    });
  };

  const toggleDepartment = (node: DepartmentTreeNode) => {
    if (isDeptInherited(node)) return;
    setSelectedDepartments((prev) => {
      if (prev.includes(node.key)) {
        return prev.filter((d) => d !== node.key);
      }
      // Clear redundant descendant departments and subtree members covered by this parent selection
      if (node.subtreeMemberIds.size > 0) {
        setSelectedUserIds((uPrev) => uPrev.filter((id) => !node.subtreeMemberIds.has(id)));
      }
      const next = prev.filter((d) => !node.descendantKeys.has(d));
      return [...next, node.key];
    });
  };

  const toggleUser = (member: OrgDirectoryMember) => {
    if (!allowSelectSelf && member.id === directory?.current_user_id) return;
    if (isMemberInherited(member)) return;
    setSelectedUserIds((prev) =>
      prev.includes(member.id) ? prev.filter((id) => id !== member.id) : [...prev, member.id],
    );
  };

  const toggleExpand = (deptKey: string) => {
    setExpandedDepts((prev) => ({ ...prev, [deptKey]: !prev[deptKey] }));
  };

  const renderDepartmentNode = (node: DepartmentTreeNode) => {
    const hasExpandableContent = node.children.length > 0 || node.members.length > 0;
    const isExpanded =
      hasExpandableContent && (trimmedQuery.length > 0 || Boolean(expandedDepts[node.key]));
    const inheritedDept = isDeptInherited(node);
    const isDeptChecked = deptSet.has(node.key);
    const checked = isDeptChecked || inheritedDept;

    return (
      <div key={node.key} className="space-y-0.5">
        <div
          className={`flex items-center gap-1 rounded-lg px-2 py-1.5 transition-colors ${
            isDeptChecked ? 'bg-accent' : inheritedDept ? 'opacity-80 hover:bg-muted/60' : 'hover:bg-muted/80'
          }`}
        >
          <button
            type="button"
            disabled={inheritedDept}
            onClick={() => toggleDepartment(node)}
            className={`shrink-0 rounded p-0.5 ${inheritedDept ? 'cursor-default' : 'cursor-pointer'}`}
            aria-label={t('workbench.scopePicker.selectDeptAria', {
              name: node.name,
              defaultValue: `勾选部门 ${node.name}`,
            })}
          >
            <CheckboxBox checked={checked} disabled={inheritedDept} />
          </button>
          <button
            type="button"
            onClick={() => {
              if (hasExpandableContent) toggleExpand(node.key);
            }}
            className={`flex min-w-0 flex-1 items-center gap-1.5 text-left ${
              hasExpandableContent ? 'cursor-pointer' : 'cursor-default'
            }`}
          >
            {hasExpandableContent ? (
              isExpanded ? (
                <ChevronDown size={12} className="shrink-0 text-muted-foreground" />
              ) : (
                <ChevronRight size={12} className="shrink-0 text-muted-foreground" />
              )
            ) : (
              <span className="w-3 shrink-0" aria-hidden="true" />
            )}
            <Folder size={14} className="shrink-0 fill-blue-500/85 text-blue-500" />
            <span className="min-w-0 flex-1 truncate text-[12px] text-foreground">
              {node.name}
            </span>
            {inheritedDept && (
              <span className="shrink-0 text-[10px] text-muted-foreground">
                {t('workbench.scopePicker.included', '已含')}
              </span>
            )}
            <span className="shrink-0 text-[10px] text-muted-foreground">
              {node.subtreeMemberIds.size}
            </span>
          </button>
        </div>

        {isExpanded && (
          <div className="space-y-0.5 pl-4">
            {node.children.map((child) => renderDepartmentNode(child))}
            {node.members.map((member) => {
              const isSelf = member.id === directory?.current_user_id;
              const lockSelf = !allowSelectSelf && isSelf;
              const inherited = checked || isMemberInherited(member);
              const memberChecked = lockSelf || inherited || userSet.has(member.id);
              const disabled = lockSelf || inherited;
              return (
                <button
                  key={`${node.key}:${member.id}`}
                  type="button"
                  disabled={disabled}
                  onClick={() => toggleUser(member)}
                  className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                    memberChecked && !disabled
                      ? 'bg-accent text-accent-foreground'
                      : 'text-foreground hover:bg-muted/80'
                  } ${disabled ? 'cursor-default opacity-75' : 'cursor-pointer'}`}
                >
                  <CheckboxBox checked={memberChecked} disabled={disabled} />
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
  };

  const totalSelected =
    allowSelectAllOrg && selectAllOrg ? 1 : selectedDepartments.length + selectedUserIds.length;
  const resolvedOrgName = organizationName?.trim() || directory?.organization_name || '';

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
            className="focus-within:border-input"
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
              {allowSelectAllOrg ? (
                <button
                  type="button"
                  onClick={toggleAllOrg}
                  className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium transition-colors ${
                    selectAllOrg
                      ? 'bg-accent text-accent-foreground'
                      : 'text-foreground hover:bg-muted/80'
                  }`}
                >
                  <CheckboxBox checked={selectAllOrg} />
                  <span className="grid h-5 w-5 shrink-0 place-items-center rounded-[5px] bg-blue-500 text-white">
                    <Building2 size={12} />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12px]">{resolvedOrgName}</span>
                  <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] font-normal text-muted-foreground">
                    {t('workbench.scopePicker.allOrgTag', '全员')}
                  </span>
                </button>
              ) : (
                <div className="flex items-center gap-2 px-2 py-1.5 font-medium text-foreground">
                  <span className="grid h-5 w-5 shrink-0 place-items-center rounded-[5px] bg-blue-500 text-white">
                    <Building2 size={12} />
                  </span>
                  <span className="truncate text-[12px]">{resolvedOrgName}</span>
                </div>
              )}

              {/* Top-level unassigned members */}
              {filteredUnassigned.map((member) => {
                const isSelf = member.id === directory.current_user_id;
                const lockSelf = !allowSelectSelf && isSelf;
                const inherited = isMemberInherited(member);
                const checked = lockSelf || inherited || userSet.has(member.id);
                const disabled = lockSelf || inherited;
                return (
                  <button
                    key={member.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => toggleUser(member)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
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
                    <span className="min-w-0 flex-1 truncate text-[12px]">{member.display_name}</span>
                    {isSelf && (
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {t('workbench.scopePicker.meBadge', '我')}
                      </span>
                    )}
                  </button>
                );
              })}

              {/* Recursive department tree */}
              {filteredTree.map((node) => renderDepartmentNode(node))}

              {filteredUnassigned.length === 0 && filteredTree.length === 0 && (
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
              {allowSelectAllOrg
                ? t('workbench.scopePicker.emptyHintWithOrg', '请从左侧勾选企业全员、部门或具体成员')
                : t('workbench.scopePicker.emptyHint', '请从左侧勾选可查看的部门或具体成员')}
            </div>
          ) : (
            <div className="space-y-1">
              {allowSelectAllOrg && selectAllOrg && (
                <div className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/60">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="grid h-5 w-5 shrink-0 place-items-center rounded-[5px] bg-blue-500 text-white">
                      <Building2 size={12} />
                    </span>
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-[12px] text-foreground">
                        {resolvedOrgName || t('workbench.templates.teamScopeOrg', '企业全员')}
                      </span>
                      <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                        {t('workbench.scopePicker.allOrgTag', '全员')}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectAllOrg(false)}
                    className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label={t('workbench.scopePicker.removeAllOrgAria', '移除企业全员')}
                  >
                    <X size={13} />
                  </button>
                </div>
              )}

              {selectedDepartments.map((deptKey) => {
                const deptNode = nodeByKey.get(deptKey) ?? nodeByName.get(deptKey);
                const displayName = deptNode?.name || deptKey;
                const subPath =
                  deptNode?.fullPath && deptNode.fullPath !== displayName ? deptNode.fullPath : '';
                return (
                  <div
                    key={`dept:${deptKey}`}
                    className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-muted/60"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Folder size={14} className="shrink-0 fill-blue-500/85 text-blue-500" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[12px] text-foreground">{displayName}</span>
                          <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                            {t('workbench.scopePicker.deptTag', '部门')}
                          </span>
                        </div>
                        {subPath && (
                          <div className="truncate text-[10px] text-muted-foreground">{subPath}</div>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedDepartments((prev) => prev.filter((d) => d !== deptKey))
                      }
                      className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label={t('workbench.scopePicker.removeDeptAria', {
                        name: displayName,
                        defaultValue: `移除部门 ${displayName}`,
                      })}
                    >
                      <X size={13} />
                    </button>
                  </div>
                );
              })}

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
                ...(allowSelectAllOrg ? { allOrg: selectAllOrg } : {}),
                departments: allowSelectAllOrg && selectAllOrg ? [] : selectedDepartments,
                userIds: allowSelectAllOrg && selectAllOrg ? [] : selectedUserIds,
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
