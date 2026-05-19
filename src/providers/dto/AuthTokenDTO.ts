export interface AuthTokenDTO {
  accessToken: string;
  tokenType: string;
  refreshToken: string | null;
  expiresAt: string | null;
  scopes: string[];
  platformActorId: string;
  rawResponse: Record<string, unknown>;
}
