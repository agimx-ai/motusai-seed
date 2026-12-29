import { z } from 'zod';

export const experienceTipsLocalPath = '/v1/experience-tips';
export const experienceTipsLocalScope = 'seed:experience-tips';
export const experienceTipsObsidianClient = 'com.motusai.obsidian';
export const experienceTipsObsidianOrigin = 'app://obsidian.md';
export const experienceTipsBodyLimit = 1_048_576;

export const experienceTipSourceSchema = z.strictObject({
  tipId: z.uuid(),
  reviewNotes: z.array(z.string().max(2048)).max(32),
});
export type ExperienceTipSource = z.infer<typeof experienceTipSourceSchema>;

export const experienceTipWriteSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('account') }),
  z.object({ kind: z.literal('edit-context'), body: z.strictObject({ tip_id: z.uuid(), ticket: z.uuid() }) }),
  z.object({ kind: z.literal('themes') }),
  z.object({ kind: z.literal('tags') }),
  z.object({ kind: z.literal('prepare'), body: z.record(z.string(), z.json()) }),
  z.object({ kind: z.literal('submit'), tipId: z.uuid(), versionId: z.uuid(), body: z.object({ user_id: z.uuid() }).strict() }),
]);
export type ExperienceTipWrite = z.infer<typeof experienceTipWriteSchema>;

const experienceTipSortSchema = z.enum(['latest', 'popular']);
export type ExperienceTipSort = z.infer<typeof experienceTipSortSchema>;
const experienceTipVisibilitySchema = z.enum(['public', 'organization']);
export type ExperienceTipVisibility = z.infer<typeof experienceTipVisibilitySchema>;
const experienceTipScopeSchema = z.enum(['all', 'organization', 'public']);
export type ExperienceTipScope = z.infer<typeof experienceTipScopeSchema>;
const experienceTipCursorSchema = z.string().min(1).max(96);
export const experienceTipSearchLimit = 160;
const experienceTipSearchSchema = z.string().trim().max(experienceTipSearchLimit).optional();
export const experienceTipActivitySeenSchema = z.object({
  articlesSince: z.iso.datetime().optional(),
  submissionsSince: z.iso.datetime().optional(),
});
export type ExperienceTipActivitySeen = z.infer<typeof experienceTipActivitySeenSchema>;
export type ExperienceTipActivityTab = 'articles' | 'my-submissions';

export const experienceTipContextSchema = z.object({
  organization: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  allowed_visibilities: z.array(experienceTipVisibilitySchema).min(1),
  default_visibility: experienceTipVisibilitySchema,
});
export type ExperienceTipContext = z.infer<typeof experienceTipContextSchema>;

export const experienceCommentLengthLimit = 2000;
const experienceCommentMarkSchema = z.strictObject({
  type: z.enum(['bold', 'italic', 'strike', 'code']),
});
const experienceCommentInlineNodeSchema = z.union([
  z.strictObject({
    type: z.literal('text'),
    text: z.string().min(1).max(experienceCommentLengthLimit),
    marks: z.array(experienceCommentMarkSchema).max(4).optional(),
  }),
  z.strictObject({
    type: z.literal('hardBreak'),
  }),
  z.object({
    type: z.literal('mention'),
    attrs: z.object({
      id: z.uuid(),
      label: z.string().trim().min(1).max(120),
    }),
  }),
]);
const experienceCommentParagraphSchema = z.strictObject({
  type: z.literal('paragraph'),
  content: z.array(experienceCommentInlineNodeSchema).max(100).optional(),
});
const experienceCommentListItemSchema = z.strictObject({
  type: z.literal('listItem'),
  content: z.array(experienceCommentParagraphSchema).min(1).max(10),
});
const experienceCommentBlockNodeSchema = z.union([
  experienceCommentParagraphSchema,
  z.strictObject({
    type: z.literal('bulletList'),
    content: z.array(experienceCommentListItemSchema).min(1).max(30),
  }),
  z.object({
    type: z.literal('orderedList'),
    attrs: z.object({ start: z.number().int().min(1).optional() }).optional(),
    content: z.array(experienceCommentListItemSchema).min(1).max(30),
  }),
]);
export const experienceCommentDocSchema = z.strictObject({
  type: z.literal('doc'),
  content: z.array(experienceCommentBlockNodeSchema).min(1).max(40),
});
export type ExperienceCommentDoc = z.infer<typeof experienceCommentDocSchema>;

export const experienceCommentImageLimitCount = 4;
export const experienceCommentImageMaxBytes = 8 * 1024 * 1024;
export const experienceCommentImageTypes = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
] as const;

export const experienceCommentImageSchema = z.object({
  id: z.uuid(),
  url: z.url({ protocol: /^https?$/ }),
});
export type ExperienceCommentImage = z.infer<typeof experienceCommentImageSchema>;

export const experienceCommentImageUploadResultSchema = z.object({
  id: z.uuid(),
  mime_type: z.string(),
  size_bytes: z.number().int().positive(),
  url: z.url({ protocol: /^https?$/ }),
});
export type ExperienceCommentImageUploadResult = z.infer<typeof experienceCommentImageUploadResultSchema>;

export const experienceCommentCreateSchema = z.strictObject({
  tipId: z.uuid(),
  content: experienceCommentDocSchema,
  parentId: z.uuid().optional(),
  imageIds: z.array(z.uuid()).max(experienceCommentImageLimitCount).optional(),
});
export type ExperienceCommentCreate = z.infer<typeof experienceCommentCreateSchema>;

export const experienceCommentReactionToggleSchema = z.strictObject({
  tipId: z.uuid(),
  commentId: z.uuid(),
  emoji: z.string().trim().min(1).max(16),
});
export type ExperienceCommentReactionToggle = z.infer<typeof experienceCommentReactionToggleSchema>;

export const experienceCommentDeleteSchema = z.strictObject({
  tipId: z.uuid(),
  commentId: z.uuid(),
});
export type ExperienceCommentDelete = z.infer<typeof experienceCommentDeleteSchema>;

export const experienceCommentAuthorSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  avatar_url: z.url({ protocol: /^https?$/ }).optional(),
  is_tip_author: z.boolean().optional(),
});
export const experienceCommentReactionSummarySchema = z.object({
  emoji: z.string(),
  count: z.number().int().positive(),
  reacted: z.boolean(),
});
export const experienceCommentReplySchema = z.object({
  id: z.uuid(),
  parent_id: z.uuid().nullable(),
  author: experienceCommentAuthorSchema,
  content: experienceCommentDocSchema,
  images: z.array(experienceCommentImageSchema).default([]),
  created_at: z.iso.datetime(),
  reactions: z.array(experienceCommentReactionSummarySchema),
  can_delete: z.boolean(),
});
export const experienceCommentItemSchema = experienceCommentReplySchema.extend({
  replies: z.array(experienceCommentReplySchema),
});
export const experienceTipCommentsResponseSchema = z.object({
  organization_name: z.string(),
  current_user: experienceCommentAuthorSchema,
  mentionable_members: z.array(experienceCommentAuthorSchema),
  comments: z.array(experienceCommentItemSchema),
  total_count: z.number().int().nonnegative(),
});
export type ExperienceCommentAuthor = z.infer<typeof experienceCommentAuthorSchema>;
export type ExperienceCommentReactionSummary = z.infer<typeof experienceCommentReactionSummarySchema>;
export type ExperienceCommentReply = z.infer<typeof experienceCommentReplySchema>;
export type ExperienceCommentItem = z.infer<typeof experienceCommentItemSchema>;
export type ExperienceTipCommentsResponse = z.infer<typeof experienceTipCommentsResponseSchema>;

export const experienceTagLimitPerTip = 5;
export const experienceTagTargetTypeSchema = z.enum(['builtin', 'plugin', 'workbench']);
export type ExperienceTagTargetType = z.infer<typeof experienceTagTargetTypeSchema>;
export const experienceTagTargetSchema = z.strictObject({
  type: experienceTagTargetTypeSchema,
  id: z.string().trim().min(1).max(160),
});
export type ExperienceTagTarget = z.infer<typeof experienceTagTargetSchema>;
export const experienceTagSchema = z.object({
  id: z.uuid(),
  scope: experienceTipVisibilitySchema,
  name: z.string(),
  slug: z.string(),
  target: experienceTagTargetSchema.nullable(),
  pinned: z.boolean(),
  sort_order: z.number().int().optional(),
  tip_count: z.number().int().nonnegative().optional(),
});
export type ExperienceTag = z.infer<typeof experienceTagSchema>;
export const experienceFeatureCandidateSchema = z.object({
  scope: experienceTipVisibilitySchema,
  name: z.string(),
  target: experienceTagTargetSchema,
  tag_id: z.uuid().nullable(),
});
export type ExperienceFeatureCandidate = z.infer<typeof experienceFeatureCandidateSchema>;
export const experienceTagsResponseSchema = z.object({
  items: z.array(experienceTagSchema),
  feature_candidates: z.array(experienceFeatureCandidateSchema),
});
export type ExperienceTagsResponse = z.infer<typeof experienceTagsResponseSchema>;
export const experienceFeatureCountsResponseSchema = z.object({
  counts: z.record(z.string(), z.number().int().nonnegative()),
});
export type ExperienceFeatureCountsResponse = z.infer<typeof experienceFeatureCountsResponseSchema>;

export const experienceTipReadSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('articles'),
    before: experienceTipCursorSchema.optional(),
    sort: experienceTipSortSchema.optional(),
    scope: experienceTipScopeSchema.optional(),
    query: experienceTipSearchSchema,
    tagId: z.uuid().optional(),
    targetType: experienceTagTargetTypeSchema.optional(),
    targetId: z.string().trim().min(1).max(160).optional(),
  }),
  z.object({ kind: z.literal('my-submissions'), before: z.uuid().optional(), query: experienceTipSearchSchema }),
  z.object({ kind: z.literal('article'), tipId: z.uuid() }),
  z.object({ kind: z.literal('comments'), tipId: z.uuid() }),
  z.object({ kind: z.literal('context') }),
  z.object({
    kind: z.literal('tags'),
    scope: experienceTipScopeSchema.optional(),
    query: z.string().trim().max(80).optional(),
  }),
  z.object({
    kind: z.literal('feature-counts'),
    targets: z.array(z.string().trim().min(1).max(180)).min(1).max(50),
  }),
  experienceTipActivitySeenSchema.extend({ kind: z.literal('activity-counts') }),
]);
export type ExperienceTipRead = z.infer<typeof experienceTipReadSchema>;

export const experienceTipCountsSchema = z.object({
  articles: z.number().int().nonnegative(),
  my_submissions: z.number().int().nonnegative(),
  as_of: z.iso.datetime(),
});
export type ExperienceTipCounts = z.infer<typeof experienceTipCountsSchema>;

export const experienceTipLikeSchema = z.object({ tipId: z.uuid(), liked: z.boolean() }).strict();
export type ExperienceTipLike = z.infer<typeof experienceTipLikeSchema>;

const experienceTipRemovalActionSchema = z.enum(['withdraw', 'remove-returned', 'delete-tip']);
export type ExperienceTipRemovalAction = z.infer<typeof experienceTipRemovalActionSchema>;
export const experienceTipRemovalSchema = z.object({
  tipId: z.uuid(), versionId: z.uuid(), action: experienceTipRemovalActionSchema,
}).strict();
export type ExperienceTipRemoval = z.infer<typeof experienceTipRemovalSchema>;

export const experienceTipEngagementSchema = z.object({
  view_count: z.number().int().nonnegative(),
  like_count: z.number().int().nonnegative(),
  liked: z.boolean(),
});
export type ExperienceTipEngagement = z.infer<typeof experienceTipEngagementSchema>;

export type ExperienceTipResult = { ok: true; value: unknown } | {
  ok: false; status: number; code: string; message: string;
};

const experienceTipSummarySchema = z.object({
  id: z.uuid(),
  tip_id: z.uuid(),
  title: z.string(),
  author: z.string(),
  visibility: experienceTipVisibilitySchema.optional(),
  organization_name: z.string().optional(),
  state: z.enum(['pending', 'returned', 'published']),
  ai_review_status: z.enum(['queued', 'running', 'failed', 'needs_review']).nullish(),
  review_notes: z.array(z.string()).optional(),
  is_latest: z.boolean().optional(),
  submitted_at: z.iso.datetime().nullable(),
  published_at: z.iso.datetime().nullable(),
  cover_url: z.url({ protocol: /^https?$/ }).optional(),
  excerpt: z.string().optional(),
  view_count: experienceTipEngagementSchema.shape.view_count.optional(),
  recent_reader_count: z.number().int().nonnegative().optional(),
  like_count: experienceTipEngagementSchema.shape.like_count.optional(),
  liked: experienceTipEngagementSchema.shape.liked.optional(),
  removal_action: experienceTipRemovalActionSchema.nullable().optional(),
  unlisted: z.object({ at: z.iso.datetime(), reason: z.string() }).optional(),
  pinned: z.boolean().optional(),
  tags: z.array(experienceTagSchema).optional(),
});

export const experienceTipPageSchema = z.object({
  items: z.array(experienceTipSummarySchema),
  next_cursor: experienceTipCursorSchema.nullable(),
  organization: z.object({ id: z.uuid(), name: z.string() }).nullable().optional(),
});

export const experienceTipShareCountSchema = z.object({ share_count: z.number().int().nonnegative() });
export const experienceTipArticleSchema = experienceTipSummarySchema.extend({
  share_count: experienceTipShareCountSchema.shape.share_count.optional(),
  share_url: z.url({ protocol: /^https?$/ }).optional(),
  comments_enabled: z.boolean().optional(),
  author_avatar_url: z.url({ protocol: /^https?$/ }).optional(),
  theme: z.string().optional(),
  body: z.string(),
  images: z.array(z.object({
    id: z.uuid(),
    url: z.url({ protocol: /^https?$/ }),
    mime_type: z.string().optional(),
  })),
});

export type ExperienceTipSummary = z.infer<typeof experienceTipSummarySchema>;
export type ExperienceTipPage = z.infer<typeof experienceTipPageSchema>;
export type ExperienceTipArticle = z.infer<typeof experienceTipArticleSchema>;
