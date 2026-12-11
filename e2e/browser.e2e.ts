import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const ADMIN_HEADERS = { "x-fake-admin": "1" };
const USER_ID = "42";

type Template = "product_v1" | "vacancy_v1";

interface BoardSeed {
  boardId: string;
  name: string;
  chatId: string;
}

function uniqueChatId(): string {
  return `-100${Date.now()}${Math.floor(Math.random() * 1000)}`;
}

async function createBoard(
  request: APIRequestContext,
  name: string,
  entitySchema: Template,
  chatId = uniqueChatId(),
  moderation: "automatic" | "manual" = "automatic",
): Promise<BoardSeed> {
  const response = await request.post("/v1/boards", {
    headers: ADMIN_HEADERS,
    data: {
      config: {
        schema_version: 1,
        name,
        source: { chat_id: chatId, topic_id: null },
        access: "members",
        entity_schema: entitySchema,
        allowed_domains: ["example.com"],
        publication: {
          ttl_seconds: 86_400,
          max_active_per_author: 100,
          moderation,
          anonymous: true,
        },
      },
    },
  });
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { boardId: string };
  return { boardId: body.boardId, name, chatId };
}

async function importListing(
  request: APIRequestContext,
  boardId: string,
  entity: Record<string, unknown>,
  slug: string,
  visibility: "active" | "pending" = "active",
): Promise<void> {
  const response = await request.post(`/v1/boards/${boardId}/import-bundle`, {
    headers: ADMIN_HEADERS,
    data: {
      bundle_schema_version: 1,
      publications: [
        {
          canonical_url: `https://example.com/${slug}`,
          source_date: new Date(Date.now() - 60_000).toISOString(),
          visibility,
          source_status: "available",
          entity,
        },
      ],
    },
  });
  expect(response.ok()).toBeTruthy();
  expect((await response.json()) as { imported: number }).toMatchObject({ imported: 1 });
}

async function openBoard(
  page: Page,
  boardId: string,
  tab?: string,
  admin = false,
): Promise<void> {
  await page.addInitScript(
    ({ id, user, isAdmin }) => {
      localStorage.setItem("chatlens.board", id);
      localStorage.setItem("chatlens.user", user);
      localStorage.setItem("chatlens.admin", isAdmin ? "1" : "0");
    },
    { id: boardId, user: USER_ID, isAdmin: admin },
  );
  const suffix = tab ? `&tab=${tab}` : "";
  await page.goto(`/?board=${boardId}${suffix}`);
  await expect(page.getByRole("heading", { name: "ChatLens" })).toBeVisible();
  await expect(page.locator(".card, .subscription, .rules, .panel").first()).toBeVisible();
}

async function openSource(
  page: Page,
  chatId: string,
  lastBoardId?: string,
  admin = false,
): Promise<void> {
  await page.addInitScript(
    ({ user, board, isAdmin }: { user: string; board?: string; isAdmin: boolean }) => {
      localStorage.setItem("chatlens.user", user);
      localStorage.setItem("chatlens.admin", isAdmin ? "1" : "0");
      localStorage.removeItem("chatlens.source");
      if (board) localStorage.setItem("chatlens.board", board);
      else localStorage.removeItem("chatlens.board");
    },
    { user: USER_ID, board: lastBoardId, isAdmin: admin },
  );
  await page.goto(`/?chat_id=${chatId}`);
  await expect(page.getByRole("heading", { name: "ChatLens" })).toBeVisible();
}

async function mockSettingsButton(page: Page): Promise<void> {
  await page.route("**/telegram-web-app.js", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
  );
  await page.addInitScript(() => {
    const scope = globalThis as unknown as {
      Telegram?: unknown;
      __openSettings?: () => void;
    };
    scope.Telegram = {
      WebApp: {
        colorScheme: "light",
        ready() {},
        expand() {},
        onEvent() {},
        offEvent() {},
        setHeaderColor() {},
        setBottomBarColor() {},
        SettingsButton: {
          show() {},
          hide() {},
          onClick(callback: () => void) {
            scope.__openSettings = callback;
          },
          offClick() {},
        },
      },
    };
  });
}

async function expectNoOverflow(page: Page): Promise<void> {
  for (const width of [234, 312, 375, 768]) {
    await page.setViewportSize({ width, height: 1100 });
    const overflow = await page.evaluate(() => {
      const scope = globalThis as unknown as {
        document: { documentElement: { scrollWidth: number } };
        innerWidth: number;
      };
      return scope.document.documentElement.scrollWidth - scope.innerWidth;
    });
    expect(overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(1);
  }
}

test("renders both templates, ignores unknown fields and isolates boards", async ({
  page,
  request,
}) => {
  const vacancy = await createBoard(request, "Vacancy E2E", "vacancy_v1");
  const product = await createBoard(request, "Product E2E", "product_v1");

  await importListing(
    request,
    vacancy.boardId,
    {
      title: 'Backend Engineer "E2E"',
      company: "Acme",
      salary_min: 90_000,
      salary_max: 150_000,
      currency: "RUB",
      remote: true,
      seniority: "senior",
      skills: ["TypeScript", "SQL"],
      location: "Berlin",
      unknown_field: "SHOULD_NOT_RENDER",
    },
    "vacancy",
  );
  await importListing(
    request,
    product.boardId,
    {
      title: "Used Bike E2E",
      price_amount: 1200,
      currency: "EUR",
      category: "bikes",
      condition: null,
      location: "Berlin",
      unknown_field: "SHOULD_NOT_RENDER",
    },
    "product",
  );

  await openBoard(page, vacancy.boardId);
  await expect(page.getByRole("heading", { name: 'Backend Engineer "E2E"' })).toBeVisible();
  await expect(page.getByText("90000–150000 RUB")).toBeVisible();
  await expect(page.getByText("Acme")).toBeVisible();
  await expect(page.getByText("Used Bike E2E")).toHaveCount(0);
  await expect(page.getByText("SHOULD_NOT_RENDER")).toHaveCount(0);
  await expectNoOverflow(page);

  await page.goto(`/?board=${product.boardId}`);
  await expect(page.getByRole("heading", { name: "Used Bike E2E" })).toBeVisible();
  await expect(page.getByText("1200 EUR")).toBeVisible();
  await expect(page.getByText("bikes")).toBeVisible();
  await expect(page.getByText('Backend Engineer "E2E"')).toHaveCount(0);
  await expect(page.getByText("SHOULD_NOT_RENDER")).toHaveCount(0);
  await expectNoOverflow(page);
});

test("keeps the catalog free of the old header, debug and admin panels", async ({
  page,
  request,
}) => {
  const board = await createBoard(request, "Clean Catalog E2E", "vacancy_v1");
  await importListing(
    request,
    board.boardId,
    { title: "Clean catalog role", company: "Acme" },
    "clean-catalog",
  );
  await openBoard(page, board.boardId, undefined, true);
  await expect(page.locator(".topbar, .devPanel, .boardCard")).toHaveCount(0);
  await expect(page.getByText("Подключение")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Оплата доски" })).toHaveCount(0);
  const search = page.locator(".searchInput");
  await expect(search).toHaveAttribute("type", "search");
  await expect(search).toHaveAttribute("enterkeyhint", "search");
  await expect(search).toHaveCSS("font-size", "16px");
});

test("shows the administrator option in Settings without debug", async ({ page, request }) => {
  const board = await createBoard(request, "Admin Settings E2E", "vacancy_v1");
  await importListing(
    request,
    board.boardId,
    { title: "Admin settings role", company: "Acme" },
    "admin-settings",
  );
  await page.route("**/telegram-web-app.js", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
  );
  await page.addInitScript(() => {
    const scope = globalThis as unknown as {
      Telegram?: unknown;
      __openSettings?: () => void;
    };
    scope.Telegram = {
      WebApp: {
        colorScheme: "light",
        ready() {},
        expand() {},
        onEvent() {},
        offEvent() {},
        setHeaderColor() {},
        setBottomBarColor() {},
        SettingsButton: {
          show() {},
          hide() {},
          onClick(callback: () => void) {
            scope.__openSettings = callback;
          },
          offClick() {},
        },
      },
    };
  });
  await openBoard(page, board.boardId, undefined, false);
  await page.evaluate(() => {
    const scope = globalThis as unknown as { __openSettings?: () => void };
    scope.__openSettings?.();
  });
  await expect(page.getByRole("heading", { name: "Администрирование" })).toBeVisible();
  const checkbox = page.getByRole("checkbox", { name: "Администратор" });
  await expect(checkbox).not.toBeChecked();
  await checkbox.check();
  await expect(checkbox).toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem("chatlens.admin"))).toBe("1");
});

test("toggles a favorite from the card and shows it in the favorites tab", async ({
  page,
  request,
}) => {
  const board = await createBoard(request, "Favorites E2E", "vacancy_v1");
  await importListing(
    request,
    board.boardId,
    { title: "Favorite role", company: "Acme" },
    "favorite",
  );
  await openBoard(page, board.boardId);
  await expect(page.getByRole("button", { name: "Добавить в избранное" })).toBeVisible();
  await page.getByRole("button", { name: "Добавить в избранное" }).click();
  await expect(page.getByRole("button", { name: "Убрать из избранного" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "Избранное" }).click();
  await expect(page.getByRole("heading", { name: "Избранное" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Favorite role" })).toBeVisible();
  await page.getByRole("button", { name: "Убрать из избранного" }).click();
  await expect(page.getByText("Пусто.")).toBeVisible();
});

test("administrator approves a pending listing from the moderation queue", async ({
  page,
  request,
}) => {
  const board = await createBoard(request, "Moderation E2E", "vacancy_v1", uniqueChatId(), "manual");
  await importListing(
    request,
    board.boardId,
    { title: "Pending role", company: "Acme" },
    "pending-role",
    "pending",
  );
  await openBoard(page, board.boardId, "mine", true);
  await expect(page.getByRole("heading", { name: "На проверке" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pending role" })).toBeVisible();
  expect(await page.locator(".catalogTools").count()).toBe(0);
  await page.getByRole("button", { name: "Одобрить" }).click();
  await expect(page.getByRole("heading", { name: "На проверке" })).toHaveCount(0);
  await page.getByRole("button", { name: "Каталог" }).click();
  await expect(page.getByRole("heading", { name: "Pending role" })).toBeVisible();
  await expectNoOverflow(page);
});

test("shows plain-language board rules without catalog data", async ({ page, request }) => {
  const board = await createBoard(request, "Rules E2E", "vacancy_v1");
  await openBoard(page, board.boardId, "rules");
  await expect(
    page.getByRole("heading", { name: "Правила простыми словами" }),
  ).toBeVisible();
  await expect(page.locator(".rules__domains")).toHaveText("example.com");
  await expect(page.getByText("1 день", { exact: false })).toBeVisible();
  await expect(page.getByText("100 активных карточек", { exact: false })).toBeVisible();
  await expect(page.getByText("Карточка появляется сразу", { exact: false })).toBeVisible();
  await expect(page.getByText("Только участники этого чата", { exact: false })).toBeVisible();
  await expect(page.getByText("30 дней для всей витрины", { exact: false })).toBeVisible();
  await expect(page.locator("article.card")).toHaveCount(0);
  await expectNoOverflow(page);
});

test("updates the link allowlist from the administrator panel", async ({ page, request }) => {
  const board = await createBoard(request, "Domains E2E", "vacancy_v1");
  await openBoard(page, board.boardId, "rules", true);
  const domains = page.getByLabel("Домены для ссылок");
  await expect(domains).toHaveAttribute("autocorrect", "off");
  await expect(domains).toHaveAttribute("autocapitalize", "none");
  await expect(domains).toHaveAttribute("autocomplete", "off");
  await expect(domains).toHaveAttribute("spellcheck", "false");
  await expect(domains).toHaveValue("example.com");
  await domains.fill("https://hh.ru/vacancy/123\navito.ru");
  await page.getByRole("button", { name: "Сохранить список" }).click();
  await expect(page.getByText("Список сохранён", { exact: false })).toBeVisible();
  await expect(page.locator(".rules__domains")).toHaveText("hh.ru, avito.ru");
  await expectNoOverflow(page);
});

test("shows the billing panel to the administrator without blocking access", async ({
  page,
  request,
}) => {
  const board = await createBoard(request, "Billing E2E", "vacancy_v1");
  await importListing(
    request,
    board.boardId,
    { title: "Billing role", company: "Acme" },
    "billing",
  );
  await openBoard(page, board.boardId, "mine", true);
  await expect(page.getByRole("heading", { name: "Оплата доски" })).toBeVisible();
  await expect(page.getByText(/Тестовый режим/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Получить счёт" })).toBeVisible();
  await expectNoOverflow(page);
});

test("opens Stars invoices with Telegram openInvoice", async ({ page, request }) => {
  const board = await createBoard(request, "Billing Invoice E2E", "vacancy_v1");
  await importListing(
    request,
    board.boardId,
    { title: "Invoice role", company: "Acme" },
    "invoice",
  );
  await page.route("**/v1/boards/*/billing/invoice", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        invoice_link: "https://t.me/invoice/e2e",
        amount: 1,
        currency: "XTR",
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      }),
    });
  });
  await openBoard(page, board.boardId, "mine", true);
  await expect(page.getByRole("heading", { name: "Оплата доски" })).toBeVisible();
  await page.evaluate(() => {
    const scope = globalThis as unknown as {
      Telegram: {
        WebApp: {
          openInvoice: (url: string, callback?: (status: string) => void) => void;
        };
      };
      __openedInvoice?: string;
    };
    scope.Telegram.WebApp.openInvoice = (url, callback) => {
      scope.__openedInvoice = url;
      callback?.("paid");
    };
  });
  await page.getByRole("button", { name: "Получить счёт" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (globalThis as unknown as { __openedInvoice?: string }).__openedInvoice,
      ),
    )
    .toBe("https://t.me/invoice/e2e");
  await expectNoOverflow(page);
});

test("persists and deletes an opt-in typed subscription", async ({ page, request }) => {
  const board = await createBoard(request, "Subscriptions E2E", "vacancy_v1");
  await importListing(
    request,
    board.boardId,
    { title: "Backend E2E", company: "Acme", salary_min: 100_000, salary_max: 140_000 },
    "backend",
  );

  await openBoard(page, board.boardId, "subscriptions");
  await page.getByLabel("Компания").fill("Acme");
  await page.getByLabel("Зарплата от").fill("80000");
  await page.getByLabel("Удалённо").selectOption("true");
  await page.getByLabel("Уведомления ботом").check();
  await page.getByRole("button", { name: "Сохранить фильтр" }).click();
  await expect(page.getByText("Уведомления включены", { exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Компания")).toHaveValue("Acme");
  await expect(page.getByLabel("Зарплата от")).toHaveValue("80000");
  await expect(page.getByLabel("Уведомления ботом")).toBeChecked();
  await expect(page.getByText("Уведомления включены", { exact: true })).toBeVisible();
  await expectNoOverflow(page);

  const saved = await request.get(`/v1/boards/${board.boardId}/subscriptions`, {
    headers: { "x-telegram-user-id": USER_ID },
  });
  expect(saved.ok()).toBeTruthy();
  expect(await saved.json()).toMatchObject({
    items: [
      {
        enabled: true,
        filter: { company: "Acme", salary_min: 80_000, remote: true },
      },
    ],
  });

  await page.getByRole("button", { name: "Удалить" }).click();
  await expect(page.getByText("Фильтр ещё не сохранён")).toBeVisible();
  const after = await request.get(`/v1/boards/${board.boardId}/subscriptions`, {
    headers: { "x-telegram-user-id": USER_ID },
  });
  expect(await after.json()).toMatchObject({ items: [] });
});

test("opens the only accessible board for a source without a picker", async ({
  page,
  request,
}) => {
  const board = await createBoard(request, "Single source board", "vacancy_v1");
  await importListing(
    request,
    board.boardId,
    { title: "Single source role", company: "Acme" },
    "single-source",
  );

  await openSource(page, board.chatId);
  await expect(page.locator(".picker")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Single source role" })).toBeVisible();
});

test("requires a choice for a shared source and highlights the last board", async ({
  page,
  request,
}) => {
  const chatId = uniqueChatId();
  const first = await createBoard(request, "Shared Vacancy", "vacancy_v1", chatId);
  const second = await createBoard(request, "Shared Products", "product_v1", chatId);
  await importListing(
    request,
    first.boardId,
    { title: "Shared vacancy role", company: "Acme" },
    "shared-vacancy",
  );
  await importListing(
    request,
    second.boardId,
    { title: "Shared product", price_amount: 1200, currency: "EUR" },
    "shared-product",
  );

  await openSource(page, chatId, first.boardId);
  await expect(page.getByRole("heading", { name: "Выберите доску" })).toBeVisible();
  const firstChoice = page.getByRole("button", { name: "Открыть доску Shared Vacancy" });
  const secondChoice = page.getByRole("button", { name: "Открыть доску Shared Products" });
  await expect(firstChoice).toHaveClass(/is-last/);
  await expect(secondChoice).not.toHaveClass(/is-last/);
  await expect(page.locator("article.card")).toHaveCount(0);
  await expect(page.getByText("Shared vacancy role")).toHaveCount(0);
  await expectNoOverflow(page);

  await secondChoice.click();
  await expect(page.locator(".picker")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Shared product" })).toBeVisible();
  await expect(page.getByText("Shared vacancy role")).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`board=${second.boardId}`));
});

test("explicit board links win and unknown links stay hidden", async ({ page, request }) => {
  const chatId = uniqueChatId();
  const first = await createBoard(request, "Explicit Vacancy", "vacancy_v1", chatId);
  const second = await createBoard(request, "Explicit Products", "product_v1", chatId);
  await importListing(
    request,
    first.boardId,
    { title: "Explicit vacancy role", company: "Acme" },
    "explicit-vacancy",
  );
  await importListing(
    request,
    second.boardId,
    { title: "Explicit product", price_amount: 1200, currency: "EUR" },
    "explicit-product",
  );

  await openSource(page, chatId);
  await page.goto(`/?board=${first.boardId}&chat_id=${chatId}`);
  await expect(page.locator(".picker")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Explicit vacancy role" })).toBeVisible();
  await expect(page.getByText("Explicit product")).toHaveCount(0);

  await page.goto(`/?board=00000000-0000-0000-0000-000000000000&chat_id=${chatId}`);
  await expect(page.locator(".picker")).toHaveCount(0);
  await expect(page.getByText("Board not found")).toBeVisible();
});

test("switching boards resets board-scoped filters, favorites and admin state", async ({
  page,
  request,
}) => {
  const chatId = uniqueChatId();
  const first = await createBoard(request, "Switch Vacancy", "vacancy_v1", chatId);
  const second = await createBoard(request, "Switch Products", "product_v1", chatId);
  await importListing(
    request,
    first.boardId,
    { title: "Switch vacancy role", company: "Alpha" },
    "switch-vacancy",
  );
  await importListing(
    request,
    second.boardId,
    { title: "Switch product", price_amount: 1200, currency: "EUR" },
    "switch-product",
  );

  await mockSettingsButton(page);
  await openSource(page, chatId);
  await page.getByRole("button", { name: "Открыть доску Switch Vacancy" }).click();
  await expect(page.getByRole("heading", { name: "Switch vacancy role" })).toBeVisible();

  await page.getByRole("button", { name: "Фильтры" }).click();
  await page.getByLabel("Компания").fill("Alpha");
  await page.getByRole("button", { name: "Применить" }).click();
  await page.getByRole("button", { name: "Добавить в избранное" }).click();
  await page.getByRole("button", { name: "Избранное" }).click();
  await expect(page.getByRole("heading", { name: "Switch vacancy role" })).toBeVisible();

  await page.evaluate(() => {
    (globalThis as unknown as { __openSettings?: () => void }).__openSettings?.();
  });
  await page.getByRole("checkbox", { name: "Администратор" }).check();
  await page.getByRole("button", { name: "Выбрать другую" }).click();
  await page.getByRole("button", { name: "Открыть доску Switch Products" }).click();

  await expect(page.getByText("Пусто.")).toBeVisible();
  await expect(page.getByText("Switch vacancy role")).toHaveCount(0);
  await page.getByRole("button", { name: "Каталог" }).click();
  await expect(page.getByRole("heading", { name: "Switch product" })).toBeVisible();
  await expect(page.getByLabel("Поиск")).toHaveValue("");
  await page.getByRole("button", { name: "Фильтры" }).click();
  await expect(page.getByLabel("Категория")).toHaveValue("");

  await page.evaluate(() => {
    (globalThis as unknown as { __openSettings?: () => void }).__openSettings?.();
  });
  await expect(page.getByRole("checkbox", { name: "Администратор" })).not.toBeChecked();
});

test("picker wraps long board names and keeps touch targets at narrow widths", async ({
  page,
  request,
}) => {
  const chatId = uniqueChatId();
  await createBoard(
    request,
    "Очень длинное название вакансий для проверки переноса",
    "vacancy_v1",
    chatId,
  );
  await createBoard(
    request,
    "Очень длинное название товаров для проверки переноса",
    "product_v1",
    chatId,
  );

  await openSource(page, chatId);
  await expect(page.getByRole("heading", { name: "Выберите доску" })).toBeVisible();
  for (const width of [234, 312]) {
    await page.setViewportSize({ width, height: 900 });
    const boxes = await page.locator(".boardChoice").evaluateAll((elements) =>
      elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left, right: rect.right, height: rect.height };
      }),
    );
    expect(boxes).toHaveLength(2);
    for (const box of boxes) {
      expect(box.height, `touch target at ${width}px`).toBeGreaterThanOrEqual(44);
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
    }
  }
  await expectNoOverflow(page);
});
