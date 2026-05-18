import { config } from "../config";
import { logger } from "../config/logger";

interface LeadAdsFormData {
  fullName?: string;
  phoneNumber?: string;
  email?: string;
  city?: string;
  [key: string]: unknown;
}

export class MetaLeadAdsService {
  private static readonly GRAPH_API_BASE = "https://graph.facebook.com/v22.0";

  /**
   * Fetch actual form data from Facebook Graph API using the leadgen_id.
   * Meta lead ad payloads are encrypted — this call decrypts them.
   */
  static async fetchLeadData(leadgenId: string): Promise<LeadAdsFormData> {
    const url = `${this.GRAPH_API_BASE}/${leadgenId}?access_token=${config.meta.pageAccessToken}`;

    logger.debug({ leadgenId }, "Fetching lead ad data from Graph API");

    const response = await fetch(url);

    if (!response.ok) {
      const errorText = await response.text();
      logger.error(
        { status: response.status, errorText },
        "Graph API request failed",
      );
      throw new Error(`Graph API error: ${response.status} ${errorText}`);
    }

    const data = (await response.json()) as Record<string, unknown>;
    logger.debug(
      { leadgenId, fieldData: (data as any).field_data },
      "Lead ad data fetched",
    );

    return this.parseFieldData(data);
  }

  private static parseFieldData(raw: Record<string, unknown>): LeadAdsFormData {
    const result: LeadAdsFormData = {};
    const fieldData = (raw as any).field_data ?? [];

    for (const field of fieldData) {
      const name = field.name ?? "";
      const value = field.values?.[0] ?? "";

      switch (name) {
        case "full_name":
          result.fullName = String(value);
          break;
        case "phone_number":
          result.phoneNumber = String(value);
          break;
        case "email":
          result.email = String(value);
          break;
        case "city":
          result.city = String(value);
          break;
        default:
          result[name] = value;
      }
    }

    return result;
  }
}
