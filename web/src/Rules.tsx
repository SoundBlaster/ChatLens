import type { JSX } from "react";
import type { BoardInfo } from "./types";

function plural(value: number, one: string, few: string, many: string): string {
  const mod10 = value % 10;
  const mod100 = value % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

function durationLabel(seconds: number): string {
  if (seconds % 86_400 === 0) {
    const days = seconds / 86_400;
    return `${days} ${plural(days, "день", "дня", "дней")}`;
  }
  if (seconds % 3_600 === 0) {
    const hours = seconds / 3_600;
    return `${hours} ${plural(hours, "час", "часа", "часов")}`;
  }
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `${minutes} ${plural(minutes, "минута", "минуты", "минут")}`;
}

export default function Rules({ board }: { board: BoardInfo }): JSX.Element {
  const domains = board.allowed_domains.length
    ? board.allowed_domains.join(", ")
    : "сайты, которые разрешил администратор";
  const exampleDomain = board.allowed_domains[0] ?? "example.com";
  const ttl = durationLabel(board.publication.ttl_seconds);
  const quota = board.publication.max_active_per_author;
  const access =
    board.access === "members"
      ? "Только участники этого чата."
      : "Все, у кого есть ссылка на витрину.";
  const moderation =
    board.publication.moderation === "automatic"
      ? "Карточка появляется сразу, если ссылка подходит."
      : "Сначала карточку проверяет администратор чата. Пока проверки нет, её не видно на витрине.";

  return (
    <section className="rules" aria-labelledby="rules-title">
      <article className="rules__intro">
        <h2 id="rules-title">Правила простыми словами</h2>
        <p>
          Эта витрина собирает полезные ссылки из чата «{board.name}». Регистрироваться не
          нужно: сообщения остаются в чате, а витрина показывает из них карточки.
        </p>
      </article>

      <article className="rules__section">
        <h3>Как добавить объявление</h3>
        <ol>
          <li>Отправьте в чат сообщение со ссылкой.</li>
          <li>Бот сам найдёт ссылку и сделает карточку.</li>
          <li>Первая строка сообщения поможет назвать карточку.</li>
        </ol>
        <p className="rules__example">
          Например: «Продаю велосипед https://{exampleDomain}/bike» — в витрине появится
          карточка с этой ссылкой.
        </p>
      </article>

      <article className="rules__section">
        <h3>Какие ссылки подойдут</h3>
        <p>
          Подходят только ссылки с сайтов: <span className="rules__domains">{domains}</span>.
          Ссылка должна начинаться с <code>https://</code>. Ссылка с другого сайта не
          появится.
        </p>
      </article>

      <article className="rules__section">
        <h3>Сколько живёт объявление</h3>
        <p>
          Карточка живёт <strong>{ttl}</strong>, потом сама исчезает из витрины. Сообщение
          в чате при этом не удаляется.
        </p>
        <p>
          У одного человека может быть не больше <strong>{quota}</strong>{" "}
          {plural(quota, "активной карточки", "активных карточек", "активных карточек")}.
          Если добавить ещё одну, самая старая карточка исчезнет с витрины. Сообщение в чате
          останется.
        </p>
      </article>

      <article className="rules__section">
        <h3>Кто увидит</h3>
        <p>{access} Имя автора в карточке не показывается.</p>
      </article>

      <article className="rules__section">
        <h3>Кто проверяет объявления</h3>
        <p>{moderation}</p>
      </article>

      <article className="rules__section">
        <h3>Оплата</h3>
        <p>
          Витрину оплачивает администратор чата, а не каждый участник. Одна оплата действует
          30 дней для всей витрины. Участникам отдельно платить не нужно.
        </p>
      </article>

      <article className="rules__section">
        <h3>Что важно помнить</h3>
        <ul>
          <li>Одинаковые ссылки показываются одной карточкой.</li>
          <li>Если убрать ссылку из сообщения, карточка исчезнет.</li>
          <li>
            Если удалить сообщение, карточка может остаться до конца срока. Её можно скрыть
            в разделе «Мои».
          </li>
          <li>
            Мы не показываем имя автора, но сайт-источник и Telegram всё равно могут его
            раскрыть. Полной анонимности в интернете не бывает.
          </li>
        </ul>
      </article>

      <article className="rules__section">
        <h3>Нужна помощь?</h3>
        <p>Напишите администратору чата.</p>
      </article>
    </section>
  );
}
