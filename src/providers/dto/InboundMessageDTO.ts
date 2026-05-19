export interface InboundMessageDTO {
  messageId: string;
  conversationId: string;
  senderId: string;
  senderName: string | null;
  recipientId: string;
  text: string;
  media: InboundMediaDTO[];
  isEcho: boolean;
  quickReplyPayload: string | null;
  timestamp: string;
  rawPayload: Record<string, unknown>;
}

export interface InboundMediaDTO {
  type: "image" | "video" | "audio" | "file" | "sticker" | "fallback";
  url: string | null;
  mimeType: string | null;
  fileSizeBytes: number | null;
}
