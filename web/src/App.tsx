import { useEffect, useState } from "react";
import type { JSX } from "react";
import { api, authHeaders } from "./api";
import Rules from "./Rules";
import type {
  BillingStatus,
  BoardInfo,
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
        ready?: () => void;
        expand?: () => void;
        openLink?: (url: string) => void;
        openInvoice?: (url: string, callback?: (status: string) => void) => void;
      };
    };
  }
}

type Tab = "catalog" | "favorites" | "mine" | "subscriptions" | "rules";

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

function entityRows(entity: Record<string, unknown>, template: Template): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  const push = (label: string, value: string | null): void => {
    if (value) rows.push([label, value]);
  };
  if (template === "product_v1") {
    const price = asNumber(entity["price_amount"]);
    const currency = asText(entity["currency"]);
    if (price !== null) push("Цена", `${price}${currency ? ` ${currency}` : ""}`);
    push("Категория", asText(entity["category"]));
    push("Состояние", asText(entity["condition"]));
    push("Локация", asText(entity["location"]));
  } else {
    push("Компания", asText(entity["company"]));
    const min = asNumber(entity["salary_min"]);
    const max = asNumber(entity["salary_max"]);
    const currency = asText(entity["currency"]);
    if (min !== null || max !== null) {
      const range = `${min ?? "…"}–${max ?? "…"}${currency ? ` ${currency}` : ""}`;
      push("Зарплата", range);
    }
    const remote = entity["remote"];
    if (typeof remote === "boolean") push("Удалённо", remote ? "да" : "нет");
    push("Уровень", asText(entity["seniority"]));
    push("Локация", asText(entity["location"]));
    const skills = entity["skills"];
    if (Array.isArray(skills) && skills.length > 0) push("Навыки", skills.join(", "));
  }
  return rows;
}

function ListingCard({
  item,
  template,
  admin,
  onHide,
  onApprove,
}: {
  item: Listing;
  template: Template;
  admin: boolean;
  onHide: (item: Listing) => void;
  onApprove: (item: Listing) => void;
}): JSX.Element {
  const title = asText(item.entity["title"]) ?? hostOf(item.canonicalUrl);
  const rows = entityRows(item.entity, template);
  return (
    <article className="card">
      <header className="card__head">
        <h3>{title}</h3>
        <span className={`badge badge--${item.visibility}`}>{item.visibility}</span>
      </header>
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <footer className="card__foot">
        <a href={item.canonicalUrl} target="_blank" rel="noreferrer noopener">
          {hostOf(item.canonicalUrl)} ↗
        </a>
        <time dateTime={item.sourceDate}>
          {new Date(item.sourceDate).toLocaleDateString("ru-RU")}
        </time>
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
  const [boardId, setBoardId] = useState(
    () => query.get("board") ?? localStorage.getItem("chatlens.board") ?? defaultBoard,
  );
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
    let cancelled = false;
    void api<BoardInfo>(`/v1/boards/${boardId}`)
      .then((info) => {
        if (!cancelled) {
          setBoard(info);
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
  }, [boardId]);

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

  async function refreshLists(mode: "reset" | "more" = "reset"): Promise<void> {
    if (!boardId || tab === "subscriptions" || tab === "rules") return;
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
        setItems((current) => (mode === "more" ? [...current, ...page.items] : page.items));
        setNextCursor(page.nextCursor);
      } else {
        const endpoint = tab === "favorites" ? "favorites" : "mine";
        const data = await api<{ items: Listing[] }>(`/v1/boards/${boardId}/${endpoint}`, {
          headers,
        });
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
    if (tab === "subscriptions") return;
    void refreshLists("reset");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardId, tab, token, authReady, authFailed]);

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

  function openBoard(): void {
    const next = boardDraft.trim();
    setBoardId(next);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("board", next);
    else url.searchParams.delete("board");
    window.history.replaceState(null, "", url);
  }

  async function moderate(item: Listing, action: "hide" | "approve"): Promise<void> {
    try {
      await api(`/v1/boards/${boardId}/listings/${item.id}/${action}`, {
        method: "POST",
        headers: authHeaders(userId, true, token),
      });
      await refreshLists("reset");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Moderation failed");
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

  return (
    <main className="app">
      <header className="topbar">
        <div>
          <h1>ChatLens</h1>
          <p>{board ? `${board.name} · ${board.entity_schema}` : "Локальное мини-приложение"}</p>
        </div>
        <div className="controls">
          <input
            aria-label="Board id"
            placeholder="board id"
            value={boardDraft}
            onChange={(event) => setBoardDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") openBoard();
            }}
          />
          <button type="button" onClick={openBoard}>
            Открыть
          </button>
          <input
            aria-label="Telegram user id"
            placeholder="user id"
            value={userId}
            onChange={(event) => setUserId(event.target.value)}
          />
          <label className="adminToggle">
            <input
              type="checkbox"
              checked={admin}
              onChange={(event) => setAdmin(event.target.checked)}
            />
            admin
          </label>
        </div>
      </header>

      <nav className="tabs">
        {(["catalog", "favorites", "mine", "subscriptions", "rules"] as const).map((value) => (
          <button
            key={value}
            type="button"
            className={tab === value ? "tab tab--active" : "tab"}
            onClick={() => setTab(value)}
          >
            {value === "catalog"
              ? "Каталог"
              : value === "favorites"
                ? "Избранное"
                : value === "mine"
                  ? "Мои"
                  : value === "subscriptions"
                    ? "Подписки"
                    : "Правила"}
          </button>
        ))}
      </nav>

      {admin && billing ? (
        <section className="billing">
          <div className="billing__head">
            <div>
              <h2>Оплата доски</h2>
              <p className="hint">
                {billing.active
                  ? `Доступ активен до ${new Date(billing.expires_at ?? "").toLocaleDateString("ru-RU")}`
                  : "Оплата ещё не активирована"} · {billing.price_stars} {billing.currency} / {billing.period_days} дней
              </p>
              <p className="hint">
                {billing.enforced
                  ? "После окончания оплаты участникам доступ закрывается."
                  : "Тестовый режим: оплата работает, но доступ пока не блокируется."}
              </p>
            </div>
            <span className={`badge badge--${billing.active ? "active" : "expired"}`}>
              {billing.active ? "active" : "inactive"}
            </span>
          </div>
          <div className="billing__actions">
            <button type="button" onClick={() => void openBillingInvoice()} disabled={billingLoading}>
              Получить счёт
            </button>
            <button type="button" onClick={() => void refreshBilling()} disabled={billingLoading}>
              Обновить
            </button>
          </div>
          {billingNotice ? <p className="hint">{billingNotice}</p> : null}
        </section>
      ) : null}

      {admin && board ? (
        <section className="settings">
          <div className="settings__head">
            <div>
              <h2>Белый список ссылок</h2>
              <p className="hint">
                Бот принимает ссылки только с этих доменов. Поддомены разрешаются
                автоматически: для <code>hh.ru</code> подойдёт <code>spb.hh.ru</code>.
              </p>
            </div>
            <span className="badge badge--active">{board.allowed_domains.length}</span>
          </div>
          <label className="settings__label" htmlFor="allowedDomains">
            Домены, по одному на строку
          </label>
          <textarea
            id="allowedDomains"
            aria-label="Домены для ссылок"
            className="settings__input"
            placeholder={"example.com\nhh.ru"}
            value={domainDraft}
            onChange={(event) => setDomainDraft(event.target.value)}
          />
          <div className="settings__actions">
            <button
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
        <section className="filters">
          <input
            aria-label="Search"
            placeholder="Поиск…"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void refreshLists("reset");
            }}
          />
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
          <button type="button" onClick={() => void refreshLists("reset")}>
            Применить
          </button>
        </section>
      ) : null}

      {tab === "subscriptions" && board ? (
        <section className="subscription">
          <div className="subscription__head">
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
            <label className="adminToggle">
              <input
                type="checkbox"
                checked={subEnabled}
                onChange={(event) => setSubEnabled(event.target.checked)}
              />
              Уведомления ботом
            </label>
          </div>
          <div className="filters">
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
          <div className="subscription__actions">
            <button type="button" onClick={() => void saveSubscription()} disabled={subLoading}>
              Сохранить фильтр
            </button>
            {subscription ? (
              <button type="button" onClick={() => void deleteSubscription()} disabled={subLoading}>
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

      {error ? <p className="error">{error}</p> : null}
      {!boardId ? <p className="hint">Укажи id доски и нажми «Открыть».</p> : null}
      {loading ? <p className="hint">Загрузка…</p> : null}

      {tab !== "subscriptions" && tab !== "rules" ? (
        <>
          <section className="grid">
            {items.map((item) =>
              template ? (
                <ListingCard
                  key={item.id}
                  item={item}
                  template={template}
                  admin={admin}
                  onHide={(listing) => void moderate(listing, "hide")}
                  onApprove={(listing) => void moderate(listing, "approve")}
                />
              ) : null,
            )}
          </section>

          {items.length === 0 && boardId && !loading ? <p className="hint">Пусто.</p> : null}
        </>
      ) : null}

      {tab === "catalog" && nextCursor ? (
        <button type="button" className="more" onClick={() => void refreshLists("more")}>
          Показать ещё
        </button>
      ) : null}
    </main>
  );
}
