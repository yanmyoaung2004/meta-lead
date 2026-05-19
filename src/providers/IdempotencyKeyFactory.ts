import type { PlatformWebhookEvent } from "./dto/PlatformWebhookEvent";

export function generateIdempotencyKey(event: PlatformWebhookEvent): string {
  switch (event.kind) {
    case "inbound_message": {
      const msgId = event.message.messageId;
      return `${event.platform}:msg:${msgId}`;
    }
    case "lead_form": {
      const ref = event.form.leadFormRef;
      return `${event.platform}:leadgen:${ref}`;
    }
    case "delivery_receipt": {
      return `${event.platform}:delivery:${event.messageId}`;
    }
    case "read_receipt": {
      return `${event.platform}:read:${event.recipientId}:${event.watermark}`;
    }
    case "echo": {
      return `${event.platform}:echo:${event.messageId}`;
    }
  }
}
