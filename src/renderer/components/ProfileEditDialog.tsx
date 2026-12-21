import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import { Loader2, Pencil } from 'lucide-react';
import type { TerminalUserProfile } from '../../shared/contracts';
import { userFacingErrorMessage } from '../lib/errors';
import { Button, DialogContent, DialogRoot, DialogTitle, Input, Label } from '@motus-ai/seed-sdk/react';
import { UserAvatar } from './UserAvatar';

const profileErrorToastId = 'profile-edit-error';

type Props = {
  user: TerminalUserProfile;
  onClose: () => void;
};

export function ProfileEditDialog({ user, onClose }: Props) {
  const { t } = useTranslation();
  const displayNameRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [displayName, setDisplayName] = useState(user.displayName);
  const [username, setUsername] = useState(user.username || '');
  const [busy, setBusy] = useState(false);
  const [processingAvatar, setProcessingAvatar] = useState(false);
  const [pendingAvatarDataUrl, setPendingAvatarDataUrl] = useState<string>();
  const unchanged =
    displayName.trim() === user.displayName && username.trim() === user.username && !pendingAvatarDataUrl;

  useEffect(() => {
    return () => {
      toast.dismiss(profileErrorToastId);
    };
  }, []);

  async function chooseAvatar(file: File | undefined) {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
      return toast.error(t('profile.avatarInvalid'), { id: profileErrorToastId });
    if (file.size > 10 * 1024 * 1024) return toast.error(t('profile.avatarTooLarge'), { id: profileErrorToastId });
    setProcessingAvatar(true);
    toast.dismiss(profileErrorToastId);
    try {
      const image = await createImageBitmap(file);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        const context = canvas.getContext('2d');
        if (!context) throw new Error(t('profile.avatarInvalid'));
        const side = Math.min(image.width, image.height);
        context.fillStyle = '#fff';
        context.fillRect(0, 0, 256, 256);
        context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 256, 256);
        const dataUrl = canvas.toDataURL('image/webp', 0.85);
        if (!dataUrl.startsWith('data:image/webp;base64,') || dataUrl.length > 512_000)
          throw new Error(t('profile.avatarInvalid'));
        setPendingAvatarDataUrl(dataUrl);
      } finally {
        image.close();
      }
    } catch {
      toast.error(t('profile.avatarInvalid'), { id: profileErrorToastId });
    } finally {
      setProcessingAvatar(false);
    }
  }

  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = displayName.trim();
    const handle = username.trim();
    if (!name || name.length > 120) {
      displayNameRef.current?.focus();
      return toast.error(t('profile.displayNameInvalid'), { id: profileErrorToastId });
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{2,79}$/.test(handle)) {
      usernameRef.current?.focus();
      return toast.error(t('profile.usernameInvalid'), { id: profileErrorToastId });
    }
    setBusy(true);
    toast.dismiss(profileErrorToastId);
    try {
      await window.motusSeed.updateProfile({
        displayName: name,
        username: handle,
        ...(pendingAvatarDataUrl ? { avatarDataUrl: pendingAvatarDataUrl } : {}),
      });
      onClose();
      toast.success(t('profile.saved'));
    } catch (reason) {
      toast.error(userFacingErrorMessage(reason), { id: profileErrorToastId });
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogRoot
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent
        className="max-w-[440px] p-6"
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <DialogTitle className="text-base">{t('profile.edit')}</DialogTitle>
        <input
          ref={avatarInputRef}
          className="hidden"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          tabIndex={-1}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            void chooseAvatar(file);
          }}
        />
        <button
          className="group relative mx-auto mt-5 block size-20 cursor-pointer overflow-hidden rounded-full bg-muted p-0 text-2xl text-foreground"
          type="button"
          disabled={busy || processingAvatar}
          aria-label={t('profile.changeAvatar')}
          onClick={() => avatarInputRef.current?.click()}
        >
          <UserAvatar
            className="grid size-full place-items-center"
            imageUrl={pendingAvatarDataUrl || user.avatarDataUrl}
            name={displayName}
          />
          <span
            className="absolute inset-0 grid place-items-center rounded-full bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
            aria-hidden="true"
          >
            <Pencil size={20} />
          </span>
        </button>
        <form className="mt-5 space-y-4" onSubmit={(event) => void save(event)}>
          <div className="space-y-1.5">
            <Label htmlFor="profile-display-name">{t('profile.displayName')}</Label>
            <Input
              ref={displayNameRef}
              id="profile-display-name"
              value={displayName}
              maxLength={120}
              disabled={busy}
              onChange={(event) => {
                toast.dismiss(profileErrorToastId);
                setDisplayName(event.target.value);
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="profile-username">{t('profile.username')}</Label>
            <div className="relative">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground"
              >
                @
              </span>
              <Input
                ref={usernameRef}
                id="profile-username"
                className="pl-7"
                value={username}
                maxLength={80}
                disabled={busy}
                onChange={(event) => {
                  toast.dismiss(profileErrorToastId);
                  setUsername(event.target.value);
                }}
              />
            </div>
            <p className="m-0 text-[11px] text-muted-foreground">{t('profile.usernameHint')}</p>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="outline"
              size="sm"
              className="h-[33px] rounded-[9px] px-[15px]"
              type="button"
              disabled={busy}
              onClick={onClose}
            >
              {t('common.cancel')}
            </Button>
            <Button
              size="sm"
              className="h-[33px] rounded-[9px] px-[15px]"
              type="submit"
              disabled={unchanged || busy || processingAvatar}
            >
              {(busy || processingAvatar) && <Loader2 size={13} className="animate-spin" />}
              <span>{t('profile.save')}</span>
            </Button>
          </div>
        </form>
      </DialogContent>
    </DialogRoot>
  );
}
