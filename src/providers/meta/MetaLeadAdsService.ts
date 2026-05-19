import { logger } from '../../config/logger';
import type { AuthTokenDTO } from '../dto/AuthTokenDTO';
import type { LeadFormSubmissionDTO, LeadFormCustomFieldDTO } from '../dto/LeadFormSubmissionDTO';

interface RawLeadAdsField {
  name: string;
  values?: string[];
}

interface RawLeadAdsResponse {
  id?: string;
  created_time?: string;
  ad_id?: string;
  ad_name?: string;
  adgroup_id?: string;
  form_id?: string;
  page_id?: string;
  field_data?: RawLeadAdsField[];
}

const GRAPH_API_BASE = 'https://graph.facebook.com/v22.0';

export class MetaLeadAdsService {
  static async fetchLeadData(leadgenId: string, token: AuthTokenDTO): Promise<LeadFormSubmissionDTO> {
    const url = `${GRAPH_API_BASE}/${leadgenId}?access_token=${token.accessToken}`;
    logger.debug({ leadgenId }, 'Fetching lead ad data from Graph API');

    const response = await fetch(url);
    const data = await response.json() as RawLeadAdsResponse;

    if (!response.ok) {
      logger.error({ status: response.status, error: data }, 'Graph API request failed');
      throw new Error(`Graph API error: ${response.status} ${JSON.stringify(data)}`);
    }

    logger.debug({ leadgenId, fieldData: data.field_data }, 'Lead ad data fetched');
    return MetaLeadAdsService.parseFieldData(leadgenId, data);
  }

  private static parseFieldData(leadgenId: string, raw: RawLeadAdsResponse): LeadFormSubmissionDTO {
    const fields = raw.field_data ?? [];

    const getFirst = (name: string): string | null => {
      const field = fields.find((f) => f.name === name);
      return field?.values?.[0] ?? null;
    };

    const customFields: LeadFormCustomFieldDTO[] = fields
      .filter((f) => !['full_name', 'phone_number', 'email', 'city', 'country'].includes(f.name))
      .map((f) => ({
        fieldName: f.name,
        fieldLabel: null,
        value: f.values?.[0] ?? '',
        fieldType: 'text' as const,
      }));

    return {
      leadFormRef: leadgenId,
      platform: 'meta',
      fullName: getFirst('full_name'),
      phoneNumber: getFirst('phone_number'),
      email: getFirst('email'),
      city: getFirst('city'),
      country: getFirst('country'),
      customFields,
      adId: raw.ad_id ?? null,
      adName: raw.ad_name ?? null,
      adGroupId: raw.adgroup_id ?? null,
      campaignId: null,
      campaignName: null,
      formId: raw.form_id ?? null,
      formName: null,
      pageId: raw.page_id ?? null,
      pageName: null,
      createdAt: raw.created_time ?? null,
      rawPayload: raw as unknown as Record<string, unknown>,
    };
  }
}
