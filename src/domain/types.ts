export type Template = "product_v1" | "vacancy_v1";
export type AccessMode = "members" | "public";
export type ModerationMode = "automatic" | "manual";
export type Visibility = "pending" | "active" | "hidden" | "rejected" | "expired" | "evicted";
export type SourceStatus = "unknown" | "available" | "unavailable";

export interface SourceConfig {
  chat_id: string;
  topic_id?: string | null;
}

export interface PublicationConfig {
  ttl_seconds: number;
  max_active_per_author: number;
  moderation: ModerationMode;
  anonymous: boolean;
}

export interface BoardConfig {
  schema_version: 1;
  name: string;
  source: SourceConfig;
  access: AccessMode;
  entity_schema: Template;
  allowed_domains: string[];
  publication: PublicationConfig;
}

export interface Board {
  id: string;
  chatId: string;
  topicId: string | null;
  configVersion: number;
  config: BoardConfig;
  secret: string;
  billingState: string;
  billingExpiresAt: string | null;
  createdAt: string;
}

export interface ProductEntity {
  title: string | null;
  price_amount: number | null;
  currency: string | null;
  category: string | null;
  condition: string | null;
  location: string | null;
  image_url: string | null;
}

export interface VacancyEntity {
  title: string | null;
  company: string | null;
  salary_min: number | null;
  salary_max: number | null;
  currency: string | null;
  remote: boolean | null;
  seniority: string | null;
  skills: string[] | null;
  location: string | null;
}

export type Entity = ProductEntity | VacancyEntity;

export interface TelegramUser {
  id: number;
  username?: string;
}

export interface TelegramChat {
  id: number | string;
}

export interface TelegramEntityRef {
  type: string;
  offset: number;
  length: number;
  url?: string;
}

export interface TelegramSuccessfulPayment {
  currency: string;
  total_amount: number;
  invoice_payload: string;
  telegram_payment_charge_id: string;
  provider_payment_charge_id?: string;
  subscription_expiration_date?: number;
}

export interface TelegramPreCheckoutQuery {
  id: string;
  from: TelegramUser;
  currency: string;
  total_amount: number;
  invoice_payload: string;
}

export interface TelegramMessage {
  message_id: number;
  date: number;
  chat: TelegramChat;
  from?: TelegramUser;
  message_thread_id?: number;
  text?: string;
  caption?: string;
  entities?: TelegramEntityRef[];
  caption_entities?: TelegramEntityRef[];
  successful_payment?: TelegramSuccessfulPayment;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  edited_message?: TelegramMessage;
  channel_post?: TelegramMessage;
  edited_channel_post?: TelegramMessage;
  pre_checkout_query?: TelegramPreCheckoutQuery;
}

export interface ImportRecord {
  messageId: number;
  sourceDate: string;
  authorId?: string | number;
  urls: string[];
  titleHint?: string;
}

export interface CatalogFilters {
  q?: string;
  category?: string;
  condition?: string;
  location?: string;
  currency?: string;
  company?: string;
  seniority?: string;
  remote?: boolean;
  priceMin?: number;
  priceMax?: number;
  salaryMin?: number;
  salaryMax?: number;
}
