import type { SeedUserOrganization, SeedUserProfile } from '@motus-ai/seed-sdk';
import type { TerminalUserProfile } from '../../shared/contracts';

/** Explicitly project public fields so account/session data and email cannot cross this broker. */
export function pluginUserProfile(
  user: TerminalUserProfile | undefined,
  organization?: SeedUserOrganization | null,
): SeedUserProfile | null {
  if (!user) return null;
  let avatar: string | null = null;
  if (user.avatarDataUrl && user.avatarDataUrl.length <= 16_384) {
    try {
      const url = new URL(user.avatarDataUrl);
      if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) avatar = url.href;
    } catch {
      // An unavailable avatar does not hide the account's display name.
    }
  }
  const normalizedOrg =
    organization && typeof organization.id === 'string' && organization.id.trim() && typeof organization.name === 'string'
      ? { id: organization.id.trim(), name: organization.name.trim() || organization.id.trim() }
      : null;
  return {
    ...(typeof user.id === 'string' && user.id.trim() ? { id: user.id.trim() } : {}),
    display_name: user.displayName,
    username: typeof user.username === 'string' && user.username.trim() ? user.username.trim() : null,
    avatar_url: avatar,
    organization: normalizedOrg,
  };
}
