export type WorkmatePublishMode = 'off' | 'org' | 'cross_org';
export type WorkmateInternalScope = 'off' | 'owner' | 'org' | 'custom';
export type WorkmateInteractionMode = 'read_only' | 'propose_mutations';
export type WorkmateInviteCodeInteractionMode = 'inherit' | WorkmateInteractionMode;
export type WorkmateRoomScope = 'internal' | 'cross_org';
export type WorkmateReceiptStatus = 'pending' | 'accepted' | 'deferred' | 'rejected' | 'revoked';

export type WorkmateShareCard = {
  id: string;
  share_code: string;
  org_id: string;
  org_name: string;
  workbench_id: string;
  workbench_title: string;
  workbench_icon?: string | null;
  scope: 'org' | 'cross_org';
  internal_scope?: WorkmateInternalScope;
  interaction_mode?: WorkmateInteractionMode;
  external_enabled?: boolean;
  external_interaction_mode?: WorkmateInteractionMode;
  external_join_approval?: boolean;
  external_redaction_fields?: string[];
  allowed_department_ids?: string[];
  allowed_user_ids?: string[];
  allowed_usernames?: string[];
  invite_code_id?: string | null;
  invite_code_label?: string | null;
  requires_approval?: boolean;
  active: boolean;
  created_at: string;
  updated_at: string;
};

export type WorkmateUpsertShareCardInput = {
  orgId?: string;
  workbenchId: string;
  workbenchTitle: string;
  workbenchIcon?: string | null;
  scope?: WorkmatePublishMode;
  internalScope?: WorkmateInternalScope;
  interactionMode?: WorkmateInteractionMode;
  externalEnabled?: boolean;
  externalInteractionMode?: WorkmateInteractionMode;
  externalJoinApproval?: boolean;
  externalRedactionFields?: string[];
  allowedDepartmentIds?: string[];
  allowedUserIds?: string[];
  allowedUsernames?: string[];
};

export type WorkmateInviteCode = {
  id: string;
  share_card_id: string;
  org_id: string;
  workbench_id: string;
  code: string;
  label: string;
  audience: 'internal' | 'external';
  interaction_mode: WorkmateInviteCodeInteractionMode;
  require_approval: boolean | null;
  expires_at: string | null;
  max_uses: number | null;
  used_count: number;
  revoked_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type WorkmateJoinRequest = {
  id: string;
  share_card_id: string;
  invite_code_id: string | null;
  org_id: string;
  workbench_id: string;
  workbench_title: string;
  room_id: string | null;
  requested_room_title: string;
  requester_user_id: string;
  requester_name: string;
  requester_org_name: string;
  note: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type WorkmateConnectedRoom = {
  room_id: string;
  room_title: string;
  room_scope: 'internal' | 'cross_org';
  share_code: string | null;
  member_count: number;
  external_org_names: string[];
  joined_at: string;
};

export type WorkmateAuditLog = {
  id: string;
  org_id: string;
  workbench_id: string;
  workbench_title: string;
  room_id: string | null;
  actor_user_id: string | null;
  actor_name: string;
  actor_org_name: string;
  action: string;
  scope: 'org' | 'cross_org';
  detail: Record<string, unknown>;
  created_at: string;
};

export type WorkbenchWorkmateGovernance = {
  org_id: string;
  org_name: string;
  org_allow_external_workmate: boolean;
  can_manage_org_policy: boolean;
  share_card: WorkmateShareCard | null;
  invite_codes: WorkmateInviteCode[];
  pending_join_requests: WorkmateJoinRequest[];
  connected_rooms: WorkmateConnectedRoom[];
  recent_audits: WorkmateAuditLog[];
};

export type WorkmateDirectoryColleague = {
  user_id: string;
  name: string;
  username: string;
  avatar_url?: string | null;
  org_id: string;
  org_name: string;
};

export type WorkmateDirectory = {
  colleagues: WorkmateDirectoryColleague[];
  workbenches: WorkmateShareCard[];
};

export type WorkmateRoomMember = {
  id: string;
  room_id: string;
  member_kind: 'user' | 'workbench';
  user_id: string | null;
  workbench_id: string | null;
  workbench_org_id: string | null;
  workbench_icon?: string | null;
  avatar_url?: string | null;
  share_code: string | null;
  display_name: string;
  org_name: string;
  role: 'owner' | 'workbench_owner' | 'member' | 'workbench';
  last_read_seq: number;
  joined_at: string;
};

export type WorkmateReceiptAction = {
  id: string;
  label: string;
  status: 'accepted' | 'deferred' | 'rejected';
  style?: 'primary' | 'neutral' | 'danger';
};

export type WorkmateReceipt = {
  id: string;
  room_id: string;
  room_title?: string;
  message_id: string | null;
  workbench_id: string;
  workbench_org_id: string | null;
  workbench_title: string;
  requester_user_id: string | null;
  requester_name: string;
  assignee_user_id: string | null;
  assignee_name?: string;
  workbench_org_name?: string;
  can_decide?: boolean;
  title: string;
  summary: string;
  actions: WorkmateReceiptAction[];
  status: WorkmateReceiptStatus;
  decided_by_user_id: string | null;
  decided_by_name: string;
  decision_note: string;
  decided_at: string | null;
  source_signal_id: string | null;
  mutation_payload: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

export type WorkmateMention = {
  kind: 'user' | 'workbench';
  id: string;
  label: string;
};

export type WorkmateAttachmentKind = 'image' | 'text' | 'file';

export type WorkmateAttachment = {
  id: string;
  room_id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  kind: WorkmateAttachmentKind;
  created_at: string;
};

export type WorkmateMessage = {
  id: string;
  room_id: string;
  seq: number;
  client_msg_id: string | null;
  kind: 'text' | 'workbench_reply' | 'receipt_request' | 'receipt_update' | 'system';
  sender_kind: 'user' | 'workbench' | 'system';
  sender_id: string;
  sender_name: string;
  body: string;
  mentions: WorkmateMention[];
  attachments?: WorkmateAttachment[];
  structured_payload: Record<string, unknown>;
  redaction_summary: Record<string, unknown>;
  receipt_id: string | null;
  receipt?: WorkmateReceipt | null;
  created_at: string;
};

export type WorkmateRoom = {
  id: string;
  scope: WorkmateRoomScope;
  title: string;
  subtitle: string;
  org_id: string | null;
  last_seq: number;
  last_read_seq: number;
  unread_count: number;
  pending_receipt_count: number;
  last_message_preview: string;
  last_message_at: string;
  members: WorkmateRoomMember[];
  created_at: string;
  updated_at: string;
};

export type WorkmateRoomDetail = {
  room: WorkmateRoom;
  messages: WorkmateMessage[];
  pending_join_requests?: WorkmateJoinRequest[];
};
