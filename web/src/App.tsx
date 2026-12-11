import { useEffect, useRef, useState } from "react";
import type { JSX } from "react";
import { api, authHeaders } from "./api";
import Rules from "./Rules";
import type {
  BillingStatus,
  BoardInfo,
  BoardSummary,
  InvoiceResponse,
  Listing,
  ListingsPage,
  Subscription,
  Template,
} from "./types";

declare global {
  interface Window {
    Telegram?: {
      WebApp?: {
        initData?: string;
        initDataUnsafe?: {
          chat?: { id: number };
          start_param?: string;
        };
        ready?: () => void;
        expand?: () => void;
        openLink?: (url: string) => void;
        openInvoice?: (url: string, callback?: (status: string) => void) => void;
        colorScheme?: "light" | "dark";
        setHeaderColor?: (color: string) => void;
        setBottomBarColor?: (color: string) => void;
        onEvent?: (event: string, callback: () => void) => void;
        offEvent?: (event: string, callback: () => void) => void;
        SettingsButton?: {
          show?: () => void;
          hide?: () => void;
          onClick?: (callback: () => void) => void;
          offClick?: (callback: () => void) => void;
        };
      };
    };
  }
}

type Tab = "catalog" | "favorites" | "mine" | "subscriptions" | "rules";
type ThemeMode = "auto" | "light" | "dark";
type IconName =
  | "catalog"
  | "favorites"
  | "mine"
  | "subscriptions"
  | "rules"
  | "moon"
  | "sun"
  | "filter"
  | "sliders"
  | "link"
  | "settings"
  | "briefcase"
  | "chevron"
  | "search";

const TAB_META: Record<Tab, { label: string; icon: IconName }> = {
  catalog: { label: "Каталог", icon: "catalog" },
  favorites: { label: "Избранное", icon: "favorites" },
  mine: { label: "Мои", icon: "mine" },
  subscriptions: { label: "Подписки", icon: "subscriptions" },
  rules: { label: "Правила", icon: "rules" },
};

const ICON_PATHS: Record<IconName, JSX.Element> = {
  catalog: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  favorites: <path d="M6 4h12v17l-6-4-6 4z" />,
  mine: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c.7-4 3.2-6 7-6s6.3 2 7 6" />
    </>
  ),
  subscriptions: <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />,
  rules: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 10.5v5M12 7.5h.01" />
    </>
  ),
  moon: <path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  filter: <path d="M4 6h16M7 12h10M10 18h4" />,
  sliders: (
    <>
      <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="8" cy="17" r="2" />
    </>
  ),
  link: <path d="M10 13a5 5 0 0 0 7.1 0l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1M14 11a5 5 0 0 0-7.1 0l-2 2a5 5 0 0 0 7.1 7.1l1.1-1.1" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4v-.2a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" />
    </>
  ),
  briefcase: (
    <>
      <rect x="3" y="7" width="18" height="14" rx="3" />
      <path d="M8 7V4h8v3M3 12h18" />
    </>
  ),
  chevron: <path d="m6 9 6 6 6-6" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4-4" />
    </>
  ),
};

function Icon({ name }: { name: IconName }): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {ICON_PATHS[name]}
    </svg>
  );
}

function visibilityLabel(visibility: string): string {
  if (visibility === "active") return "В эфире";
  if (visibility === "pending") return "На проверке";
  if (visibility === "hidden") return "Скрыто";
  if (visibility === "rejected") return "Отклонено";
  if (visibility === "expired") return "Истекло";
  if (visibility === "evicted") return "Вытеснено";
  return visibility;
}

function primaryAmount(entity: Record<string, unknown>, template: Template): string | null {
  if (template === "product_v1") {
    const price = asNumber(entity["price_amount"]);
    const currency = asText(entity["currency"]);
    if (price !== null) return `${price}${currency ? ` ${currency}` : ""}`;
    return null;
  }
  const min = asNumber(entity["salary_min"]);
  const max = asNumber(entity["salary_max"]);
  const currency = asText(entity["currency"]);
  if (min === null && max === null) return null;
  return `${min ?? "…"}–${max ?? "…"}${currency ? ` ${currency}` : ""}`;
}

function listingTags(entity: Record<string, unknown>, template: Template): string[] {
  const tags: string[] = [];
  if (template === "product_v1") {
    for (const key of ["category", "condition"]) {
      const value = asText(entity[key]);
      if (value) tags.push(value);
    }
    return tags;
  }
  const remote = entity["remote"];
  if (typeof remote === "boolean") tags.push(remote ? "Удалённо" : "В офисе");
  for (const key of ["seniority", "location"]) {
    const value = asText(entity[key]);
    if (value) tags.push(value);
  }
  const skills = entity["skills"];
  if (Array.isArray(skills)) {
    for (const skill of skills) {
      if (typeof skill === "string" && skill.trim() !== "") tags.push(skill);
    }
  }
  return tags;
}

const PRODUCT_FIELDS: ReadonlyArray<readonly [string, string]> = [
  ["category", "Категория"],
  ["condition", "Состояние"],
  ["location", "Локация"],
  ["currency", "Валюта"],
  ["price_min", "Цена от"],
  ["price_max", "Цена до"],
];

const VACANCY_FIELDS: ReadonlyArray<readonly [string, string]> = [
  ["company", "Компания"],
  ["location", "Локация"],
  ["currency", "Валюта"],
  ["seniority", "Уровень"],
  ["salary_min", "Зарплата от"],
  ["salary_max", "Зарплата до"],
];

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function draftFromFilter(filter: Record<string, unknown>): Record<string, string> {
  const draft: Record<string, string> = {};
  for (const [key, value] of Object.entries(filter)) {
    if (typeof value === "string") draft[key] = value;
    else if (typeof value === "number" || typeof value === "boolean") draft[key] = String(value);
  }
  return draft;
}

function filterFromDraft(draft: Record<string, string>): Record<string, string> {
  const filter: Record<string, string> = {};
  for (const [key, value] of Object.entries(draft)) {
    const trimmed = value.trim();
    if (trimmed !== "") filter[key] = trimmed;
  }
  return filter;
}

function normalizeDomainInput(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (trimmed === "") return "";
  try {
    if (trimmed.includes("://")) return new URL(trimmed).hostname.toLowerCase();
  } catch {
    return trimmed;
  }
  return (trimmed.split("/")[0] ?? "").replace(/\.$/, "");
}

function parseDomains(value: string): string[] {
  return value
    .split(/[\s,;]+/)
    .map(normalizeDomainInput)
    .filter((domain) => domain !== "");
}

interface SourceContext {
  chatId: string;
  topicId: string | null;
}

function normalizedTopic(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function parseSourceParam(raw: string | null | undefined): SourceContext | null {
  if (!raw) return null;
  const value = raw.trim();
  if (value.startsWith("{")) {
    try {
      const parsed = JSON.parse(value) as { chat_id?: unknown; chat?: unknown; topic_id?: unknown };
      const chat = parsed.chat_id ?? parsed.chat;
      if (typeof chat === "string" || typeof chat === "number") {
        return {
          chatId: String(chat),
          topicId:
            typeof parsed.topic_id === "string" || typeof parsed.topic_id === "number"
              ? String(parsed.topic_id)
              : null,
        };
      }
    } catch {
      // fall through to query-string parsing
    }
  }
  const params = new URLSearchParams(value);
  const chat = params.get("chat_id") ?? params.get("chat");
  if (chat) return { chatId: chat, topicId: normalizedTopic(params.get("topic_id")) };
  if (value.startsWith("chat:")) {
    const [, chatId, topicId] = value.split(":");
    if (chatId) return { chatId, topicId: normalizedTopic(topicId) };
  }
  return null;
}

function readSourceContext(query: URLSearchParams): SourceContext | null {
  const queryChat = query.get("chat_id") ?? query.get("chat");
  if (queryChat) {
    return { chatId: queryChat, topicId: normalizedTopic(query.get("topic_id")) };
  }
  const startParam =
    query.get("tgWebAppStartParam") ?? window.Telegram?.WebApp?.initDataUnsafe?.start_param;
  const fromStart = parseSourceParam(startParam);
  if (fromStart) return fromStart;
  const chat = window.Telegram?.WebApp?.initDataUnsafe?.chat;
  if (chat && typeof chat.id === "number") {
    return { chatId: String(chat.id), topicId: null };
  }
  const saved = localStorage.getItem("chatlens.source");
  if (saved) {
    try {
      const parsed = JSON.parse(saved) as { chatId?: unknown; topicId?: unknown };
      if (typeof parsed.chatId === "string" && parsed.chatId !== "") {
        return {
          chatId: parsed.chatId,
          topicId: typeof parsed.topicId === "string" ? parsed.topicId : null,
        };
      }
    } catch {
      // ignore invalid stored source
    }
  }
  return null;
}

function templateTitle(template: Template): string {
  return template === "product_v1" ? "Товары" : "Вакансии";
}

function ListingCard({
  item,
  template,
  admin,
  favorite,
  onHide,
  onApprove,
  onToggleFavorite,
}: {
  item: Listing;
  template: Template;
  admin: boolean;
  favorite: boolean;
  onHide: (item: Listing) => void;
  onApprove: (item: Listing) => void;
  onToggleFavorite: (item: Listing) => void;
}): JSX.Element {
  const host = hostOf(item.canonicalUrl);
  const title = asText(item.entity["title"]) ?? host;
  const amount = primaryAmount(item.entity, template);
  const tags = listingTags(item.entity, template);
  const subtitle =
    (template === "vacancy_v1" ? asText(item.entity["company"]) : asText(item.entity["location"])) ??
    host;
  const sourceDate = new Date(item.sourceDate).toLocaleDateString("ru-RU");
  return (
    <article className="card">
      <header className="card__source">
        <span className="card__avatar" aria-hidden="true">
          {host.slice(0, 2).toUpperCase()}
        </span>
        <span className="card__sourceText">
          <b>{host}</b>
          <small>{sourceDate}</small>
        </span>
        <span className={`badge badge--${item.visibility}`}>{visibilityLabel(item.visibility)}</span>
      </header>
      <h3>{title}</h3>
      <p className="card__subtitle">{subtitle}</p>
      {amount ? <p className="card__amount">{amount}</p> : null}
      {tags.length > 0 ? (
        <div className="tags">
          {tags.map((tag) => (
            <span className="tag" key={tag}>
              {tag}
            </span>
          ))}
        </div>
      ) : null}
      <footer className="card__foot">
        <a className="card__link" href={item.canonicalUrl} target="_blank" rel="noreferrer noopener">
          Открыть
          <span className="card__linkHost"> · {host}</span> ↗
        </a>
        <button
          className={favorite ? "card__favorite is-active" : "card__favorite"}
          type="button"
          aria-label={favorite ? "Убрать из избранного" : "Добавить в избранное"}
          aria-pressed={favorite}
          title={favorite ? "В избранном" : "В избранное"}
          onClick={() => onToggleFavorite(item)}
        >
          <Icon name="favorites" />
        </button>
        {admin ? (
          <span className="card__admin">
            <button type="button" onClick={() => onHide(item)}>
              Скрыть
            </button>
            <button type="button" onClick={() => onApprove(item)}>
              Одобрить
            </button>
          </span>
        ) : null}
      </footer>
    </article>
  );
}

export default function App(): JSX.Element {
  const query = new URLSearchParams(window.location.search);
  const defaultBoard = (import.meta.env.VITE_DEFAULT_BOARD as string | undefined) ?? "";
  const explicitBoard = query.get("board");
  const [sourceContext] = useState<SourceContext | null>(() =>
    readSourceContext(new URLSearchParams(window.location.search)),
  );
  const [boardId, setBoardId] = useState(
    () =>
      explicitBoard ??
      (sourceContext ? "" : (localStorage.getItem("chatlens.board") ?? defaultBoard)),
  );
  const [lastBoardId, setLastBoardId] = useState(
    () => localStorage.getItem("chatlens.board") ?? defaultBoard,
  );
  const [discoveredBoards, setDiscoveredBoards] = useState<BoardSummary[] | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [discoveryLoading, setDiscoveryLoading] = useState(false);
  const [boardDraft, setBoardDraft] = useState(boardId);
  const [userId, setUserId] = useState(() => localStorage.getItem("chatlens.user") ?? "42");
  const [admin, setAdmin] = useState(
    () => query.get("admin") === "1" || localStorage.getItem("chatlens.admin") === "1",
  );
  const [token, setToken] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(() => {
    const requested = query.get("tab");
    return requested === "favorites" ||
      requested === "mine" ||
      requested === "subscriptions" ||
      requested === "rules"
      ? requested
      : "catalog";
  });
  const [board, setBoard] = useState<BoardInfo | null>(null);
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [items, setItems] = useState<Listing[]>([]);
  const [moderationItems, setModerationItems] = useState<Listing[]>([]);
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(() => new Set());
  const listRequestRef = useRef(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authFailed, setAuthFailed] = useState(false);
  const [subFilters, setSubFilters] = useState<Record<string, string>>({});
  const [subEnabled, setSubEnabled] = useState(false);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [subLoading, setSubLoading] = useState(false);
  const [subNotice, setSubNotice] = useState<string | null>(null);
  const [billing, setBilling] = useState<BillingStatus | null>(null);
  const [billingLoading, setBillingLoading] = useState(false);
  const [billingNotice, setBillingNotice] = useState<string | null>(null);
  const [domainDraft, setDomainDraft] = useState("");
  const [domainsLoading, setDomainsLoading] = useState(false);
  const [domainsNotice, setDomainsNotice] = useState<string | null>(null);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem("chatlens.themeMode");
    return saved === "light" || saved === "dark" || saved === "auto" ? saved : "auto";
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  useEffect(() => {
    localStorage.setItem("chatlens.board", boardId);
  }, [boardId]);
  useEffect(() => {
    localStorage.setItem("chatlens.user", userId);
  }, [userId]);
  useEffect(() => {
    localStorage.setItem("chatlens.admin", admin ? "1" : "0");
  }, [admin]);
  useEffect(() => {
    if (!sourceContext) return;
    localStorage.setItem("chatlens.source", JSON.stringify(sourceContext));
  }, [sourceContext]);
  useEffect(() => {
    const webApp = window.Telegram?.WebApp;
    const apply = (): void => {
      const telegramScheme = webApp?.colorScheme;
      const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
      const resolved =
        themeMode === "auto"
          ? (telegramScheme ?? (systemDark ? "dark" : "light"))
          : themeMode;
      document.documentElement.dataset.theme = resolved;
      webApp?.setHeaderColor?.(resolved === "dark" ? "#111820" : "#f2f3f7");
      webApp?.setBottomBarColor?.(resolved === "dark" ? "#1d2733" : "#ffffff");
    };
    apply();
    localStorage.setItem("chatlens.themeMode", themeMode);
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    media?.addEventListener?.("change", apply);
    webApp?.onEvent?.("themeChanged", apply);
    return () => {
      media?.removeEventListener?.("change", apply);
      webApp?.offEvent?.("themeChanged", apply);
    };
  }, [themeMode]);

  useEffect(() => {
    const settingsButton = window.Telegram?.WebApp?.SettingsButton;
    if (!settingsButton) return;
    const openSettings = (): void => setSettingsOpen((open) => !open);
    settingsButton.show?.();
    settingsButton.onClick?.(openSettings);
    return () => {
      settingsButton.offClick?.(openSettings);
      settingsButton.hide?.();
    };
  }, []);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setSettingsOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [settingsOpen]);

  useEffect(() => {
    window.Telegram?.WebApp?.ready?.();
    window.Telegram?.WebApp?.expand?.();
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const initData =
      window.Telegram?.WebApp?.initData || hash.get("tgWebAppData") || "";
    if (!initData) {
      setAuthReady(true);
      return;
    }
    let cancelled = false;
    void api<{ userId: number | null; token?: string }>("/v1/auth/telegram", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ initData }),
    })
      .then((result) => {
        if (cancelled) return;
        if (result.userId !== null) setUserId(String(result.userId));
        if (result.token) setToken(result.token);
        setError(null);
        setAuthReady(true);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setAuthFailed(true);
        setAuthReady(true);
        setError(cause instanceof Error ? cause.message : "Telegram auth failed");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!boardId) {
      setBoard(null);
      return;
    }
    if (!authReady || authFailed) return;
    let cancelled = false;
    void api<BoardInfo>(`/v1/boards/${boardId}`, {
      headers: authHeaders(userId, admin, token),
    })
      .then((info) => {
        if (!cancelled) {
          setBoard(info);
          setBoardDraft(info.id);
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setBoard(null);
          setError(cause instanceof Error ? cause.message : "Board not found");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [boardId, userId, admin, token, authReady, authFailed]);

  useEffect(() => {
    if (!authReady || authFailed || boardId || !sourceContext) return;
    let cancelled = false;
    setDiscoveryLoading(true);
    setError(null);
    const params = new URLSearchParams({ chat_id: sourceContext.chatId });
    if (sourceContext.topicId) params.set("topic_id", sourceContext.topicId);
    void api<{ items: BoardSummary[] }>(`/v1/boards?${params.toString()}`, {
      headers: authHeaders(userId, false, token),
    })
      .then((result) => {
        if (cancelled) return;
        setDiscoveredBoards(result.items);
        if (result.items.length === 0) {
          setPickerOpen(false);
          setError("Нет доступных досок для этого чата");
          return;
        }
        if (result.items.length === 1) {
          const only = result.items[0]!;
          setPickerOpen(false);
          setBoardId(only.id);
          setBoardDraft(only.id);
          setLastBoardId(only.id);
          localStorage.setItem("chatlens.board", only.id);
          return;
        }
        setPickerOpen(true);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setPickerOpen(false);
          setError(cause instanceof Error ? cause.message : "Не удалось получить список досок");
        }
      })
      .finally(() => {
        if (!cancelled) setDiscoveryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, authFailed, boardId, sourceContext, userId, token]);

  useEffect(() => {
    setDomainDraft(board?.allowed_domains.join("\n") ?? "");
  }, [board?.id, board?.version]);

  useEffect(() => {
    if (!authReady || authFailed || !admin || !boardId) {
      setBilling(null);
      return;
    }
    let cancelled = false;
    void api<BillingStatus>(`/v1/boards/${boardId}/billing`, {
      headers: authHeaders(userId, true, token),
    })
      .then((status) => {
        if (!cancelled) setBilling(status);
      })
      .catch(() => {
        if (!cancelled) setBilling(null);
      });
    return () => {
      cancelled = true;
    };
  }, [boardId, userId, admin, token, authReady, authFailed]);

  async function refreshBilling(): Promise<void> {
    if (!boardId) return;
    setBillingLoading(true);
    setBillingNotice(null);
    try {
      const status = await api<BillingStatus>(`/v1/boards/${boardId}/billing`, {
        headers: authHeaders(userId, true, token),
      });
      setBilling(status);
      setBillingNotice(status.active ? "Оплата подтверждена" : "Платёж ещё не подтверждён");
    } catch (cause) {
      setBillingNotice(cause instanceof Error ? cause.message : "Не удалось обновить оплату");
    } finally {
      setBillingLoading(false);
    }
  }

  async function openBillingInvoice(): Promise<void> {
    if (!boardId) return;
    setBillingLoading(true);
    setBillingNotice(null);
    try {
      const invoice = await api<InvoiceResponse>(`/v1/boards/${boardId}/billing/invoice`, {
        method: "POST",
        headers: authHeaders(userId, true, token),
      });
      const webApp = window.Telegram?.WebApp;
      if (webApp?.openInvoice) {
        setBillingNotice("Открываю счёт Telegram…");
        webApp.openInvoice(invoice.invoice_link, (status) => {
          if (status === "paid") {
            setBillingNotice("Оплата получена. Обновляю статус…");
            setTimeout(() => void refreshBilling(), 1500);
          } else if (status === "pending") {
            setBillingNotice("Платёж обрабатывается. Нажми «Обновить» через несколько секунд.");
          } else if (status === "failed") {
            setBillingNotice("Платёж не прошёл. Попробуй ещё раз.");
          } else {
            setBillingNotice("Счёт закрыт без оплаты.");
          }
        });
      } else if (webApp?.openLink) {
        webApp.openLink(invoice.invoice_link);
        setBillingNotice("Счёт открыт. После оплаты нажми «Обновить».");
      } else {
        window.open(invoice.invoice_link, "_blank", "noopener,noreferrer");
        setBillingNotice("Счёт открыт. После оплаты нажми «Обновить».");
      }
    } catch (cause) {
      setBillingNotice(cause instanceof Error ? cause.message : "Не удалось создать счёт");
    } finally {
      setBillingLoading(false);
    }
  }

  async function saveDomains(): Promise<void> {
    if (!board) return;
    setDomainsLoading(true);
    setDomainsNotice(null);
    try {
      const saved = await api<{ version: number; allowed_domains: string[] }>(
        `/v1/boards/${board.id}/allowed-domains`,
        {
          method: "PUT",
          headers: {
            ...authHeaders(userId, true, token),
            "content-type": "application/json",
          },
          body: JSON.stringify({
            expectedVersion: board.version,
            allowed_domains: parseDomains(domainDraft),
          }),
        },
      );
      setBoard({ ...board, allowed_domains: saved.allowed_domains, version: saved.version });
      setDomainsNotice("Список сохранён");
    } catch (cause) {
      setDomainsNotice(cause instanceof Error ? cause.message : "Не удалось сохранить список");
    } finally {
      setDomainsLoading(false);
    }
  }

  async function refreshModeration(): Promise<void> {
    if (!boardId || !admin) {
      setModerationItems([]);
      return;
    }
    try {
      const data = await api<{ items: Listing[] }>(`/v1/boards/${boardId}/moderation`, {
        headers: authHeaders(userId, true, token),
      });
      setModerationItems(data.items);
    } catch {
      setModerationItems([]);
    }
  }

  async function refreshLists(mode: "reset" | "more" = "reset"): Promise<void> {
    if (!boardId || tab === "subscriptions" || tab === "rules") return;
    const requestId = ++listRequestRef.current;
    setLoading(true);
    setError(null);
    try {
      const headers = authHeaders(userId, admin, token);
      if (tab === "catalog") {
        const params = new URLSearchParams();
        if (q.trim()) params.set("q", q.trim());
        for (const [key, value] of Object.entries(filters)) {
          if (value.trim() !== "") params.set(key, value.trim());
        }
        params.set("limit", "20");
        if (mode === "more" && nextCursor) params.set("cursor", nextCursor);
        const page = await api<ListingsPage>(`/v1/boards/${boardId}/listings?${params}`, {
          headers,
        });
        if (requestId !== listRequestRef.current) return;
        setItems((current) => (mode === "more" ? [...current, ...page.items] : page.items));
        setNextCursor(page.nextCursor);
      } else {
        const endpoint = tab === "favorites" ? "favorites" : "mine";
        const data = await api<{ items: Listing[] }>(`/v1/boards/${boardId}/${endpoint}`, {
          headers,
        });
        if (requestId !== listRequestRef.current) return;
        setItems(data.items);
        setNextCursor(null);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!authReady || authFailed) return;
    void refreshModeration();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardId, admin, token, authReady, authFailed]);

  useEffect(() => {
    if (!authReady || authFailed) return;
    if (tab === "subscriptions") return;
    void refreshLists("reset");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardId, tab, token, authReady, authFailed]);

  useEffect(() => {
    if (!authReady || authFailed || !boardId) return;
    let cancelled = false;
    void api<{ items: Listing[] }>(`/v1/boards/${boardId}/favorites`, {
      headers: authHeaders(userId, admin, token),
    })
      .then((data) => {
        if (!cancelled) setFavoriteIds(new Set(data.items.map((item) => item.id)));
      })
      .catch(() => {
        if (!cancelled) setFavoriteIds(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, [boardId, userId, admin, token, authReady, authFailed]);

  useEffect(() => {
    if (!authReady || authFailed || !boardId || tab !== "subscriptions") return;
    let cancelled = false;
    setSubLoading(true);
    setError(null);
    void api<{ items: Subscription[] }>(`/v1/boards/${boardId}/subscriptions`, {
      headers: authHeaders(userId, admin, token),
    })
      .then((data) => {
        if (cancelled) return;
        const current = data.items[0] ?? null;
        setSubscription(current);
        setSubFilters(current ? draftFromFilter(current.filter) : {});
        setSubEnabled(current?.enabled ?? false);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "Failed to load subscription");
        }
      })
      .finally(() => {
        if (!cancelled) setSubLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [boardId, tab, userId, admin, token, authReady, authFailed]);

  function selectBoard(
    next: string,
    options: { resetAdmin?: boolean; clearSource?: boolean } = {},
  ): void {
    setBoardId(next);
    setBoardDraft(next);
    setBoard(null);
    setQ("");
    setFilters({});
    setShowFilters(false);
    setItems([]);
    setFavoriteIds(new Set());
    setNextCursor(null);
    setSubscription(null);
    setSubFilters({});
    setSubEnabled(false);
    setSubNotice(null);
    setBilling(null);
    setBillingNotice(null);
    setDomainDraft("");
    setError(null);
    setLoading(false);
    setSubLoading(false);
    setBillingLoading(false);
    setPickerOpen(false);
    setSettingsOpen(false);
    if (next) {
      localStorage.setItem("chatlens.board", next);
      setLastBoardId(next);
    }
    if (options.resetAdmin) setAdmin(false);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("board", next);
    else url.searchParams.delete("board");
    if (options.clearSource !== false) {
      url.searchParams.delete("chat_id");
      url.searchParams.delete("chat");
      url.searchParams.delete("topic_id");
    }
    window.history.replaceState(null, "", url);
  }

  function chooseBoard(next: string): void {
    selectBoard(next, { resetAdmin: true, clearSource: true });
  }

  function openBoard(): void {
    selectBoard(boardDraft.trim(), { resetAdmin: false, clearSource: false });
  }

  async function moderate(item: Listing, action: "hide" | "approve"): Promise<void> {
    try {
      await api(`/v1/boards/${boardId}/listings/${item.id}/${action}`, {
        method: "POST",
        headers: authHeaders(userId, true, token),
      });
      await refreshLists("reset");
      await refreshModeration();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Moderation failed");
    }
  }

  async function toggleFavorite(item: Listing): Promise<void> {
    if (!boardId) return;
    const next = !favoriteIds.has(item.id);
    setFavoriteIds((current) => {
      const updated = new Set(current);
      if (next) updated.add(item.id);
      else updated.delete(item.id);
      return updated;
    });
    if (!next && tab === "favorites") {
      listRequestRef.current += 1;
      setItems((current) => current.filter((listing) => listing.id !== item.id));
    }
    try {
      await api(`/v1/boards/${boardId}/favorites/${item.id}`, {
        method: next ? "PUT" : "DELETE",
        headers: authHeaders(userId, false, token),
      });
    } catch (cause) {
      setFavoriteIds((current) => {
        const updated = new Set(current);
        if (next) updated.delete(item.id);
        else updated.add(item.id);
        return updated;
      });
      if (!next && tab === "favorites") void refreshLists("reset");
      setError(cause instanceof Error ? cause.message : "Failed to update favorite");
    }
  }

  async function saveSubscription(): Promise<void> {
    if (!boardId) return;
    setSubLoading(true);
    setError(null);
    setSubNotice(null);
    try {
      const saved = await api<Subscription>(`/v1/boards/${boardId}/subscriptions`, {
        method: "POST",
        headers: {
          ...authHeaders(userId, admin, token),
          "content-type": "application/json",
        },
        body: JSON.stringify({ filter: filterFromDraft(subFilters), enabled: subEnabled }),
      });
      setSubscription(saved);
      setSubFilters(draftFromFilter(saved.filter));
      setSubEnabled(saved.enabled);
      setSubNotice(saved.enabled ? "Сохранено: уведомления включены" : "Сохранено без уведомлений");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to save subscription");
    } finally {
      setSubLoading(false);
    }
  }

  async function deleteSubscription(): Promise<void> {
    if (!boardId || !subscription) return;
    setSubLoading(true);
    setError(null);
    setSubNotice(null);
    try {
      await api(`/v1/boards/${boardId}/subscriptions/${subscription.id}`, {
        method: "DELETE",
        headers: authHeaders(userId, admin, token),
      });
      setSubscription(null);
      setSubFilters({});
      setSubEnabled(false);
      setSubNotice("Подписка удалена");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to delete subscription");
    } finally {
      setSubLoading(false);
    }
  }

  const template = board?.entity_schema;
  const fields = template === "product_v1" ? PRODUCT_FIELDS : VACANCY_FIELDS;
  const templateLabel = template === "product_v1" ? "Товары" : "Вакансии";
  const pageTitle =
    tab === "catalog"
      ? templateLabel
      : tab === "favorites"
        ? "Избранное"
        : "Мои";
  const activeFilterCount =
    Object.values(filters).filter((value) => value.trim() !== "").length + (q.trim() ? 1 : 0);
  const debug = query.get("debug") === "1";

  return (
    <main className="app">
      <h1 className="sr-only">ChatLens</h1>

      <div className="app__main">
        {tab !== "subscriptions" && tab !== "rules" ? (
          <h2 className="pageTitle">{pageTitle}</h2>
        ) : null}

        {tab === "mine" && admin && billing ? (
          <section className="panel billing">
            <div className="panel__head">
              <div>
                <h2>Оплата доски</h2>
                <p className="hint">
                  {billing.active
                    ? `Доступ активен до ${new Date(billing.expires_at ?? "").toLocaleDateString("ru-RU")}`
                    : "Оплата ещё не активирована"}{" "}
                  · {billing.price_stars} {billing.currency} / {billing.period_days} дней
                </p>
              </div>
              <span className={`badge badge--${billing.active ? "active" : "expired"}`}>
                {billing.active ? "Активна" : "Не активна"}
              </span>
            </div>
            <p className="hint">
              {billing.enforced
                ? "После окончания оплаты участникам доступ закрывается."
                : "Тестовый режим: оплата работает, но доступ пока не блокируется."}
            </p>
            <div className="actions">
              <button
                className="primary"
                type="button"
                onClick={() => void openBillingInvoice()}
                disabled={billingLoading}
              >
                Получить счёт
              </button>
              <button
                className="secondary"
                type="button"
                onClick={() => void refreshBilling()}
                disabled={billingLoading}
              >
                Обновить
              </button>
            </div>
            {billingNotice ? <p className="hint">{billingNotice}</p> : null}
          </section>
        ) : null}

        {tab === "rules" && admin && board ? (
          <section className="panel settings">
            <div className="panel__head">
              <div>
                <h2>Белый список ссылок</h2>
                <p className="hint">
                  Бот принимает ссылки только с этих доменов. Поддомены разрешаются
                  автоматически: для <code>hh.ru</code> подойдёт <code>spb.hh.ru</code>.
                </p>
              </div>
              <span className="badge badge--active">{board.allowed_domains.length}</span>
            </div>
            <label className="field" htmlFor="allowedDomains">
              <span>Домены, по одному на строку</span>
              <textarea
                id="allowedDomains"
                aria-label="Домены для ссылок"
                className="settings__input"
                placeholder={"example.com\nhh.ru"}
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                value={domainDraft}
                onChange={(event) => setDomainDraft(event.target.value)}
              />
            </label>
            <div className="actions">
              <button
                className="primary"
                type="button"
                onClick={() => void saveDomains()}
                disabled={domainsLoading || parseDomains(domainDraft).length === 0}
              >
                Сохранить список
              </button>
            </div>
            <p className="hint">
              Можно вставить адрес со страницы: <code>https://hh.ru/vacancy/123</code> —
              сохранится <code>hh.ru</code>.
            </p>
            {domainsNotice ? <p className="hint">{domainsNotice}</p> : null}
          </section>
        ) : null}

        {tab === "catalog" && board ? (
          <section className="catalogTools">
            <div className="searchRow">
              <input
                className="searchInput"
                type="search"
                inputMode="search"
                enterKeyHint="search"
                aria-label="Поиск"
                placeholder="Должность, компания, город"
                value={q}
                onChange={(event) => setQ(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void refreshLists("reset");
                }}
              />
              <button
                className={`iconButton iconButton--surface ${
                  showFilters || activeFilterCount > 0 ? "is-active" : ""
                }`}
                type="button"
                aria-label="Фильтры"
                aria-expanded={showFilters || activeFilterCount > 0}
                onClick={() => setShowFilters((visible) => !visible)}
              >
                <Icon name="sliders" />
                {activeFilterCount > 0 ? (
                  <span className="iconButton__count">{activeFilterCount}</span>
                ) : null}
              </button>
            </div>
            {showFilters || activeFilterCount > 0 ? (
              <div className="filterPanel">
                <div className="filterGrid">
                  {fields.map(([key, label]) => (
                    <input
                      key={key}
                      aria-label={label}
                      placeholder={label}
                      value={filters[key] ?? ""}
                      onChange={(event) =>
                        setFilters((current) => ({ ...current, [key]: event.target.value }))
                      }
                    />
                  ))}
                  {template === "vacancy_v1" ? (
                    <select
                      aria-label="Удалённо"
                      value={filters["remote"] ?? ""}
                      onChange={(event) =>
                        setFilters((current) => ({ ...current, remote: event.target.value }))
                      }
                    >
                      <option value="">Удалённо: любое</option>
                      <option value="true">Удалённо: да</option>
                      <option value="false">Удалённо: нет</option>
                    </select>
                  ) : null}
                </div>
                <button className="primary" type="button" onClick={() => void refreshLists("reset")}>
                  Применить
                </button>
              </div>
            ) : null}
          </section>
        ) : null}

        {tab === "subscriptions" && board ? (
          <section className="panel subscription">
            <div className="panel__head">
              <div>
                <h2>Подписка</h2>
                <p className="hint">
                  {subscription
                    ? subscription.enabled
                      ? "Уведомления включены"
                      : "Сохранено без уведомлений"
                    : "Фильтр ещё не сохранён"}
                </p>
              </div>
              <label className="toggleRow">
                <input
                  type="checkbox"
                  checked={subEnabled}
                  onChange={(event) => setSubEnabled(event.target.checked)}
                />
                <span>Уведомления ботом</span>
              </label>
            </div>
            <div className="filterGrid">
              {fields.map(([key, label]) => (
                <input
                  key={key}
                  aria-label={label}
                  placeholder={label}
                  value={subFilters[key] ?? ""}
                  onChange={(event) =>
                    setSubFilters((current) => ({ ...current, [key]: event.target.value }))
                  }
                />
              ))}
              {template === "vacancy_v1" ? (
                <select
                  aria-label="Удалённо"
                  value={subFilters["remote"] ?? ""}
                  onChange={(event) =>
                    setSubFilters((current) => ({ ...current, remote: event.target.value }))
                  }
                >
                  <option value="">Удалённо: любое</option>
                  <option value="true">Удалённо: да</option>
                  <option value="false">Удалённо: нет</option>
                </select>
              ) : null}
            </div>
            <div className="actions">
              <button
                className="primary"
                type="button"
                onClick={() => void saveSubscription()}
                disabled={subLoading}
              >
                Сохранить фильтр
              </button>
              {subscription ? (
                <button
                  className="secondary"
                  type="button"
                  onClick={() => void deleteSubscription()}
                  disabled={subLoading}
                >
                  Удалить
                </button>
              ) : null}
            </div>
            <p className="hint">
              Фильтр сохраняется для этой доски. Уведомления приходят только после включения и
              запуска бота; без запуска бота доставка не удастся. Поля берутся из метаданных
              источника: если сайт их не отдаёт, фильтр по ним не сработает.
            </p>
            {subLoading ? <p className="hint">Загрузка подписки…</p> : null}
            {subNotice ? <p className="hint">{subNotice}</p> : null}
          </section>
        ) : null}

        {tab === "rules" && board ? <Rules board={board} /> : null}

        {discoveryLoading ? <p className="notice">Ищем доступные доски…</p> : null}
        {error ? <p className="notice notice--error">{error}</p> : null}
        {!boardId && !sourceContext && !discoveryLoading ? (
          <p className="notice">Открой Mini App из Telegram или добавь ?board=&lt;id&gt;.</p>
        ) : null}
        {loading ? <p className="notice">Загрузка…</p> : null}

        {tab !== "subscriptions" && tab !== "rules" ? (
          <>
            {tab === "mine" && admin && moderationItems.length > 0 ? (
              <section className="panel moderation">
                <div className="panel__head">
                  <div>
                    <h2>На проверке</h2>
                    <p className="hint">Карточки ждут решения администратора.</p>
                  </div>
                  <span className="badge badge--pending">{moderationItems.length}</span>
                </div>
                <div className="grid">
                  {moderationItems.map((item) =>
                    template ? (
                      <ListingCard
                        key={item.id}
                        item={item}
                        template={template}
                        admin
                        favorite={favoriteIds.has(item.id)}
                        onHide={(listing) => void moderate(listing, "hide")}
                        onApprove={(listing) => void moderate(listing, "approve")}
                        onToggleFavorite={(listing) => void toggleFavorite(listing)}
                      />
                    ) : null,
                  )}
                </div>
              </section>
            ) : null}

            {items.length > 0 ? (
              <section className="grid">
                {items.map((item) =>
                  template ? (
                    <ListingCard
                      key={item.id}
                      item={item}
                      template={template}
                      admin={admin}
                      favorite={favoriteIds.has(item.id)}
                      onHide={(listing) => void moderate(listing, "hide")}
                      onApprove={(listing) => void moderate(listing, "approve")}
                      onToggleFavorite={(listing) => void toggleFavorite(listing)}
                    />
                  ) : null,
                )}
              </section>
            ) : null}

            {items.length === 0 && boardId && !loading ? (
              <div className="emptyState">
                <b>Пусто.</b>
                <span className="hint">Здесь появятся карточки из сообщений.</span>
              </div>
            ) : null}
          </>
        ) : null}

        {tab === "catalog" && nextCursor ? (
          <button
            type="button"
            className="secondary more"
            onClick={() => void refreshLists("more")}
          >
            Показать ещё
          </button>
        ) : null}
      </div>

      {!pickerOpen ? (
        <nav className="bottomNav" aria-label="Разделы">
          {(["catalog", "favorites", "mine", "subscriptions", "rules"] as const).map((value) => {
            const meta = TAB_META[value];
            return (
              <button
                key={value}
                type="button"
                className={tab === value ? "navItem is-active" : "navItem"}
                aria-label={meta.label}
                aria-current={tab === value ? "page" : undefined}
                onClick={() => setTab(value)}
              >
                <Icon name={meta.icon} />
                <span className="navItem__label">{meta.label}</span>
              </button>
            );
          })}
        </nav>
      ) : null}

      {pickerOpen && discoveredBoards ? (
        <div className="pickerBackdrop">
          <section
            className="picker"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pickerTitle"
          >
            <div>
              <h2 id="pickerTitle">Выберите доску</h2>
              <p className="hint">
                В этом чате несколько досок. Данные, фильтры и подписки между ними не смешиваются.
              </p>
            </div>
            <div className="picker__list">
              {discoveredBoards.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={
                    item.id === lastBoardId ? "boardChoice is-last" : "boardChoice"
                  }
                  aria-label={`Открыть доску ${item.name}`}
                  onClick={() => chooseBoard(item.id)}
                >
                  <span className="boardChoice__main">
                    <b>{item.name}</b>
                    <small>{templateTitle(item.entity_schema)}</small>
                  </span>
                  {item.id === lastBoardId ? (
                    <span className="badge badge--active">Последняя</span>
                  ) : (
                    <Icon name="chevron" />
                  )}
                </button>
              ))}
            </div>
          </section>
        </div>
      ) : null}

      {settingsOpen ? (
        <div
          className="sheetBackdrop"
          role="presentation"
          onClick={() => setSettingsOpen(false)}
        >
          <section
            className="sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settingsTitle"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="sheet__head">
              <h2 id="settingsTitle">Настройки</h2>
              <button
                className="iconButton sheet__close"
                type="button"
                aria-label="Закрыть настройки"
                onClick={() => setSettingsOpen(false)}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path d="M4 4l8 8M12 4l-8 8" />
                </svg>
              </button>
            </div>
            <div className="settingsGroup">
              <h3>Тема</h3>
              <p className="hint">
                «Как в Telegram» подстраивается под тему приложения автоматически.
              </p>
              <div className="segmented" role="group" aria-label="Тема оформления">
                {(
                  [
                    ["auto", "Как в Telegram"],
                    ["light", "Светлая"],
                    ["dark", "Тёмная"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={themeMode === value ? "segmented__item is-active" : "segmented__item"}
                    aria-pressed={themeMode === value}
                    onClick={() => setThemeMode(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {discoveredBoards && discoveredBoards.length > 1 ? (
              <div className="settingsGroup">
                <h3>Доска</h3>
                <p className="hint">{board?.name ?? "Доска не выбрана"}</p>
                <button
                  className="secondary"
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    setPickerOpen(true);
                  }}
                >
                  Выбрать другую
                </button>
              </div>
            ) : null}
            <div className="settingsGroup">
              <h3>Администрирование</h3>
              <p className="hint">
                Включает панели «Оплата доски» и «Белый список ссылок» в соответствующих
                вкладках.
              </p>
              <label className="toggleRow">
                <input
                  type="checkbox"
                  checked={admin}
                  onChange={(event) => setAdmin(event.target.checked)}
                />
                <span>Администратор</span>
              </label>
            </div>
            {debug ? (
              <div className="settingsGroup">
                <h3>Отладка</h3>
                <p className="hint">
                  Служебные поля для локальной проверки доски и пользователя. В обычном
                  режиме скрыты.
                </p>
                <label className="field">
                  <span>Доска</span>
                  <input
                    aria-label="Board id"
                    placeholder="board id"
                    value={boardDraft}
                    onChange={(event) => setBoardDraft(event.target.value)}
                  />
                </label>
                <button className="primary" type="button" onClick={openBoard}>
                  Открыть доску
                </button>
                <label className="field">
                  <span>Пользователь</span>
                  <input
                    aria-label="Telegram user id"
                    placeholder="user id"
                    value={userId}
                    onChange={(event) => setUserId(event.target.value)}
                  />
                </label>
              </div>
            ) : null}
          </section>
        </div>
      ) : null}
    </main>
  );
}
