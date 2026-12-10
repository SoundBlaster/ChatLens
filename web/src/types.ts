export type Template = "product_v1" | "vacancy_v1";

export interface BoardSummary {
  id: string;
  name: string;
  entity_schema: Template;
}

export interface BoardInfo {
  id: string;
  name: string;
  access: "members" | "public";
  entity_schema: Template;
  allowed_domains: string[];
  publication: {
    ttl_seconds: number;
    max_active_per_author: number;
    moderation: string;
    anonymous: boolean;
  };
  version: number;
}

export interface Listing {
  id: string;
  canonicalUrl: string;
  sourceDate: string;
  expiresAt: string;
  visibility: string;
  sourceStatus: string;
  entity: Record<string, unknown>;
}

export interface ListingsPage {
  items: Listing[];
  nextCursor: string | null;
}

export interface Subscription {
  id: string;
  filter: Record<string, unknown>;
  enabled: boolean;
}

export interface BillingStatus {
  active: boolean;
  enforced: boolean;
  expires_at: string | null;
  price_stars: number;
  currency: string;
  period_days: number;
}

export interface InvoiceResponse {
  invoice_link: string;
  amount: number;
  currency: string;
  expires_at: string;
}
