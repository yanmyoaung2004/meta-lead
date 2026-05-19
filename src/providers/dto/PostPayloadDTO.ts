export interface PostPayloadDTO {
  idempotencyKey: string;
  text: string;
  subject?: string;
  media: PostMediaDTO[];
  messageType: "direct" | "template" | "broadcast";
  platformTags?: Record<string, string>;
  replyToMessageId?: string;
  priority: "standard" | "urgent";
}

export interface PostMediaDTO {
  url: string;
  type: "image" | "video" | "document" | "audio";
  mimeType: string;
  fileName: string;
  fileSizeBytes: number;
  caption?: string;
  width?: number;
  height?: number;
}
