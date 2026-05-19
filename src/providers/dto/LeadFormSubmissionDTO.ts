export interface LeadFormSubmissionDTO {
  leadFormRef: string;
  platform: "meta" | "tiktok" | "linkedin";
  fullName: string | null;
  phoneNumber: string | null;
  email: string | null;
  city: string | null;
  country: string | null;
  customFields: LeadFormCustomFieldDTO[];
  adId: string | null;
  adName: string | null;
  adGroupId: string | null;
  campaignId: string | null;
  campaignName: string | null;
  formId: string | null;
  formName: string | null;
  pageId: string | null;
  pageName: string | null;
  createdAt: string | null;
  rawPayload: Record<string, unknown>;
}

export interface LeadFormCustomFieldDTO {
  fieldName: string;
  fieldLabel: string | null;
  value: string | string[];
  fieldType: "text" | "number" | "email" | "phone" | "date" | "dropdown" | "checkbox" | "textarea";
}
