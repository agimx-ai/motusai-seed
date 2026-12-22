export type SeedUserOrganization = {
  id: string;
  name: string;
};

/** Public presentation data for the current Seed account; never includes credentials or email. */
export type SeedUserProfile = {
  id?: string;
  display_name: string;
  username?: string | null;
  avatar_url: string | null;
  organization?: SeedUserOrganization | null;
};

export type SeedUserService = {
  /** Returns null when Seed is signed out. Does not open a login or authorization flow. */
  getProfile(signal?: AbortSignal): Promise<SeedUserProfile | null>;
};

export function createUserProfileClient(
  invokeHost: (service: string, args: Record<string, unknown>) => Promise<unknown>,
  owner: AbortSignal,
): SeedUserService {
  return {
    async getProfile(signal) {
      const active = signal ? AbortSignal.any([owner, signal]) : owner;
      active.throwIfAborted();
      const value = await invokeHost('seed.user-profile', { operation: 'read' });
      active.throwIfAborted();
      if (value === null) return null;
      const profile = value as SeedUserProfile;
      if (
        !profile ||
        typeof profile.display_name !== 'string' ||
        profile.display_name.length > 200 ||
        (profile.avatar_url !== null && typeof profile.avatar_url !== 'string')
      )
        throw new Error('Invalid user profile response.');
      if (profile.avatar_url !== null) {
        let url: URL;
        try {
          url = new URL(profile.avatar_url);
        } catch {
          throw new Error('Invalid user avatar URL.');
        }
        if (
          profile.avatar_url.length > 16_384 ||
          !['https:', 'http:'].includes(url.protocol) ||
          url.username ||
          url.password
        )
          throw new Error('Invalid user avatar URL.');
      }
      let id: string | undefined;
      if (profile.id !== undefined) {
        if (typeof profile.id !== 'string' || !profile.id.trim() || profile.id.length > 128) {
          throw new Error('Invalid user profile response.');
        }
        id = profile.id;
      }
      let username: string | null | undefined;
      if (profile.username !== undefined) {
        if (profile.username !== null && (typeof profile.username !== 'string' || profile.username.length > 128)) {
          throw new Error('Invalid user profile response.');
        }
        username = profile.username;
      }
      let organization: SeedUserOrganization | null | undefined;
      if (profile.organization !== undefined) {
        if (profile.organization !== null) {
          if (
            !profile.organization ||
            typeof profile.organization !== 'object' ||
            typeof profile.organization.id !== 'string' ||
            !profile.organization.id.trim() ||
            profile.organization.id.length > 200 ||
            typeof profile.organization.name !== 'string' ||
            profile.organization.name.length > 200
          ) {
            throw new Error('Invalid user profile response.');
          }
          organization = { id: profile.organization.id, name: profile.organization.name };
        } else {
          organization = null;
        }
      }
      return {
        ...(id !== undefined ? { id } : {}),
        display_name: profile.display_name,
        ...(username !== undefined ? { username } : {}),
        avatar_url: profile.avatar_url,
        ...(organization !== undefined ? { organization } : {}),
      };
    },
  };
}
