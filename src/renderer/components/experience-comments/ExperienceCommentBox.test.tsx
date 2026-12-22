// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ExperienceTipCommentsResponse, ExperienceTipRead } from '../../../shared/experience-tips';
import { SeedI18nProvider } from '../../i18n';
import { ExperienceCommentBox } from './ExperienceCommentBox';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const sampleComments: ExperienceTipCommentsResponse = {
  organization_name: 'Org Alpha',
  current_user: {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Alice',
  },
  mentionable_members: [
    { id: '22222222-2222-4222-8222-222222222222', name: 'Bob' },
  ],
  comments: [
    {
      id: '33333333-3333-4333-8333-333333333333',
      parent_id: null,
      author: {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Bob',
        is_tip_author: true,
      },
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'mention', attrs: { id: '11111111-1111-4111-8111-111111111111', label: 'Alice' } },
              { type: 'text', text: ' check ' },
              { type: 'text', text: 'config.json', marks: [{ type: 'code' }] },
            ],
          },
        ],
      },
      images: [
        {
          id: '66666666-6666-4666-8666-666666666666',
          url: 'https://cloud.example.test/api/v1/experience-tip-comment-images/66666666-6666-4666-8666-666666666666?ticket=sample',
        },
      ],
      created_at: new Date().toISOString(),
      reactions: [{ emoji: '👍', count: 1, reacted: false }],
      can_delete: false,
      replies: [
        {
          id: '44444444-4444-4444-8444-444444444444',
          parent_id: '33333333-3333-4333-8333-333333333333',
          author: {
            id: '11111111-1111-4111-8111-111111111111',
            name: 'Alice',
          },
          content: {
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Got it, thanks!' }] }],
          },
          images: [],
          created_at: new Date().toISOString(),
          reactions: [],
          can_delete: true,
        },
      ],
    },
  ],
  total_count: 2,
};

it('renders org-scoped comments, expands nested replies, and toggles emoji reactions', async () => {
  const readExperienceTips = vi.fn(async (request: ExperienceTipRead) => {
    if (request.kind === 'comments') return sampleComments;
    return { items: [], next_cursor: null };
  });
  const toggleExperienceTipCommentReaction = vi.fn(async () => ({
    reactions: [{ emoji: '👍', count: 2, reacted: true }],
  }));
  vi.stubGlobal('motusSeed', {
    readExperienceTips,
    toggleExperienceTipCommentReaction,
    createExperienceTipComment: vi.fn(),
    uploadExperienceTipCommentImage: vi.fn(),
    deleteExperienceTipComment: vi.fn(),
    snapshot: async () => ({ languagePreference: 'en-US', locale: 'en-US' }),
    subscribe: () => () => {},
  });

  render(
    <SeedI18nProvider>
      <ExperienceCommentBox tipId="55555555-5555-4555-8555-555555555555" />
    </SeedI18nProvider>,
  );

  expect(await screen.findByRole('button', { name: 'Comment' })).toBeTruthy();
  expect(screen.queryByText('Members only')).toBeNull();
  expect(screen.getByText('@Alice')).toBeTruthy();
  expect(screen.getByText('config.json')).toBeTruthy();
  expect(screen.getByText('Author')).toBeTruthy();
  expect(screen.queryByText('Got it, thanks!')).toBeNull();

  // Clicking a comment image opens the ImagePreview lightbox.
  fireEvent.click(screen.getByRole('button', { name: 'Preview image' }));
  expect(await screen.findByRole('dialog')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  // Expand collapsed reply thread.
  fireEvent.click(screen.getByRole('button', { name: '1 reply' }));
  expect(await screen.findByText('Got it, thanks!')).toBeTruthy();

  // Toggle emoji reaction.
  const thumbsUp = screen.getByRole('button', { name: /👍/ });
  fireEvent.click(thumbsUp);
  await waitFor(() =>
    expect(toggleExperienceTipCommentReaction).toHaveBeenCalledWith({
      tipId: '55555555-5555-4555-8555-555555555555',
      commentId: '33333333-3333-4333-8333-333333333333',
      emoji: '👍',
    }),
  );
  await waitFor(() => expect(thumbsUp.getAttribute('aria-pressed')).toBe('true'));
});

it('omits empty-state banner and zero count badge while keeping the composer on top when there are no comments', async () => {
  const emptyComments: ExperienceTipCommentsResponse = {
    organization_name: 'Org Alpha',
    current_user: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Alice',
    },
    mentionable_members: [],
    comments: [],
    total_count: 0,
  };
  vi.stubGlobal('motusSeed', {
    readExperienceTips: async (request: ExperienceTipRead) =>
      request.kind === 'comments' ? emptyComments : { items: [], next_cursor: null },
    toggleExperienceTipCommentReaction: vi.fn(),
    createExperienceTipComment: vi.fn(),
    uploadExperienceTipCommentImage: vi.fn(),
    deleteExperienceTipComment: vi.fn(),
    snapshot: async () => ({ languagePreference: 'en-US', locale: 'en-US' }),
    subscribe: () => () => {},
  });

  render(
    <SeedI18nProvider>
      <ExperienceCommentBox tipId="55555555-5555-4555-8555-555555555555" />
    </SeedI18nProvider>,
  );

  expect(await screen.findByRole('button', { name: 'Comment' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Comment' })).toBeTruthy();
  expect(screen.queryByText('No comments yet. Start the discussion for your team.')).toBeNull();
  const heading = screen.getByRole('heading', { name: 'Team discussion' });
  expect(heading.parentElement?.textContent).not.toContain('0');
});

it('uploads an attached image and submits an image-only comment', async () => {
  const emptyComments: ExperienceTipCommentsResponse = {
    organization_name: 'Org Alpha',
    current_user: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Alice',
    },
    mentionable_members: [],
    comments: [],
    total_count: 0,
  };
  const uploadedId = '77777777-7777-4777-8777-777777777777';
  const uploadedUrl = `https://cloud.example.test/api/v1/experience-tip-comment-images/${uploadedId}?ticket=t1`;
  const uploadExperienceTipCommentImage = vi.fn(async () => ({
    id: uploadedId,
    mime_type: 'image/png',
    size_bytes: 8,
    url: uploadedUrl,
  }));
  const createExperienceTipComment = vi.fn(async () => ({
    id: '88888888-8888-4888-8888-888888888888',
    parent_id: null,
    author: emptyComments.current_user,
    content: { type: 'doc' as const, content: [{ type: 'paragraph' as const }] },
    images: [{ id: uploadedId, url: uploadedUrl }],
    created_at: new Date().toISOString(),
    reactions: [],
    can_delete: true,
  }));

  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-preview');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.stubGlobal('motusSeed', {
    readExperienceTips: async (request: ExperienceTipRead) =>
      request.kind === 'comments' ? emptyComments : { items: [], next_cursor: null },
    toggleExperienceTipCommentReaction: vi.fn(),
    createExperienceTipComment,
    uploadExperienceTipCommentImage,
    deleteExperienceTipComment: vi.fn(),
    snapshot: async () => ({ languagePreference: 'en-US', locale: 'en-US' }),
    subscribe: () => () => {},
  });

  const { container } = render(
    <SeedI18nProvider>
      <ExperienceCommentBox tipId="55555555-5555-4555-8555-555555555555" />
    </SeedI18nProvider>,
  );

  expect(await screen.findByRole('button', { name: 'Comment' })).toBeTruthy();
  const submitButton = screen.getByRole('button', { name: 'Comment' });
  expect((submitButton as HTMLButtonElement).disabled).toBe(true);

  const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
  expect(fileInput).toBeTruthy();
  const file = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'shot.png', { type: 'image/png' });
  fireEvent.change(fileInput, { target: { files: [file] } });

  await waitFor(() => expect(uploadExperienceTipCommentImage).toHaveBeenCalledTimes(1));
  await waitFor(() => expect((submitButton as HTMLButtonElement).disabled).toBe(false));

  fireEvent.click(submitButton);
  await waitFor(() =>
    expect(createExperienceTipComment).toHaveBeenCalledWith({
      tipId: '55555555-5555-4555-8555-555555555555',
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
      imageIds: [uploadedId],
    }),
  );
});

it('falls back to currentUserAvatarUrl for the composer and current user comments when backend omits avatar_url', async () => {
  const fallbackAvatar = 'data:image/webp;base64,QUJD';
  const commentsWithSelfReply: ExperienceTipCommentsResponse = {
    organization_name: 'Org Alpha',
    current_user: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Alice',
    },
    mentionable_members: [],
    comments: [
      {
        id: '33333333-3333-4333-8333-333333333333',
        parent_id: null,
        author: {
          id: '22222222-2222-4222-8222-222222222222',
          name: 'Bob',
        },
        content: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] }],
        },
        images: [],
        created_at: new Date().toISOString(),
        reactions: [],
        can_delete: false,
        replies: [
          {
            id: '44444444-4444-4444-8444-444444444444',
            parent_id: '33333333-3333-4333-8333-333333333333',
            author: {
              id: '11111111-1111-4111-8111-111111111111',
              name: 'Alice',
            },
            content: {
              type: 'doc',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Reply from Alice' }] }],
            },
            images: [],
            created_at: new Date().toISOString(),
            reactions: [],
            can_delete: true,
          },
        ],
      },
    ],
    total_count: 2,
  };
  vi.stubGlobal('motusSeed', {
    readExperienceTips: async (request: ExperienceTipRead) =>
      request.kind === 'comments' ? commentsWithSelfReply : { items: [], next_cursor: null },
    toggleExperienceTipCommentReaction: vi.fn(),
    createExperienceTipComment: vi.fn(),
    uploadExperienceTipCommentImage: vi.fn(),
    deleteExperienceTipComment: vi.fn(),
    snapshot: async () => ({ languagePreference: 'en-US', locale: 'en-US' }),
    subscribe: () => () => {},
  });

  const { container } = render(
    <SeedI18nProvider>
      <ExperienceCommentBox
        tipId="55555555-5555-4555-8555-555555555555"
        currentUserAvatarUrl={fallbackAvatar}
      />
    </SeedI18nProvider>,
  );

  expect(await screen.findByText('Bob')).toBeTruthy();
  // Expand self reply so we verify both composer and reply avatar use fallbackAvatar
  fireEvent.click(screen.getByRole('button', { name: '1 reply' }));
  expect(await screen.findByText('Reply from Alice')).toBeTruthy();

  const imgs = Array.from(container.querySelectorAll('img')).filter(
    (img) => img.getAttribute('src') === fallbackAvatar,
  );
  expect(imgs.length).toBe(2);
});
