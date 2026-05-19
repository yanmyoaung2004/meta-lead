export interface PublishResultDTO {
  success: boolean;
  platformMessageId: string | null;
  conversationId: string | null;
  platformTimestamp: string | null;
  httpStatus: number;
  errorMessage?: string;
  platformErrorCode?: string;
  rateLimitRemaining?: number;
  rateLimitResetAt?: string;
  rawResponse: Record<string, unknown>;
}
