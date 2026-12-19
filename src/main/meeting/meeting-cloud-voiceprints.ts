export const VOICEPRINT_MODEL_VERSION = 'campplus-zh-cn-16k-v1';
export const VOICEPRINT_MODEL_FILENAME = '3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx';

export type CloudVoiceprintMember = {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
};

export type CloudVoiceprintEntry = {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  model_version: string;
  embedding_dim: number;
  embedding: number[];
  sample_count: number;
  updated_at: string;
};

export type CloudOrgVoiceprintDirectory = {
  model_version: string;
  members: CloudVoiceprintMember[];
  voiceprints: CloudVoiceprintEntry[];
};

export class MeetingCloudVoiceprints {
  constructor(
    private readonly baseUrl: string,
    private readonly getAccessToken: (rejectedToken?: string) => Promise<string>,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
    let token = await this.getAccessToken();
    const url = new URL(`/api/v1${path}`, this.baseUrl).toString();
    const send = (authToken: string) => {
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${authToken}`);
      if (init.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      return this.fetchImpl(url, { ...init, headers });
    };
    let response = await send(token);
    if (response.status === 401) {
      token = await this.getAccessToken(token);
      response = await send(token);
    }
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { code?: string; message?: string } | null;
      throw Object.assign(new Error(payload?.message || `Voiceprint API failed (${response.status}).`), {
        code: payload?.code || 'voiceprint_api_failed',
        statusCode: response.status,
      });
    }
    return (await response.json()) as T;
  }

  async fetchOrgVoiceprints(orgId: string): Promise<CloudOrgVoiceprintDirectory> {
    const encodedOrg = encodeURIComponent(orgId);
    const encodedVersion = encodeURIComponent(VOICEPRINT_MODEL_VERSION);
    return await this.requestJson<CloudOrgVoiceprintDirectory>(
      `/organizations/${encodedOrg}/voiceprints?model_version=${encodedVersion}`,
    );
  }

  async upsertVoiceprint(orgId: string, userId: string, embedding: number[]): Promise<void> {
    const encodedOrg = encodeURIComponent(orgId);
    const encodedUser = encodeURIComponent(userId);
    await this.requestJson(`/organizations/${encodedOrg}/voiceprints/${encodedUser}`, {
      method: 'PUT',
      body: JSON.stringify({
        model_version: VOICEPRINT_MODEL_VERSION,
        embedding,
      }),
    });
  }

  async deleteOwnVoiceprint(orgId: string): Promise<{ deleted: number }> {
    const encodedOrg = encodeURIComponent(orgId);
    return await this.requestJson<{ deleted: number }>(`/organizations/${encodedOrg}/voiceprints/me`, {
      method: 'DELETE',
    });
  }
}
