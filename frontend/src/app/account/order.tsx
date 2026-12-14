import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, errorText, post, upload } from "../../api";

export const labels: Record<string, string> = {
  pending: "Ожидает обработки",
  review: "На рассмотрении",
  offered: "Сформировано предложение",
  declined: "Предложение отклонено",
  accepted: "Предложение принято",
  in_progress: "В работе",
  ready: "Готово",
  delivered: "Сдано",
  rejected: "Отказано",
};
const next: Record<string, string> = {
  pending: "review",
  accepted: "in_progress",
  in_progress: "ready",
  ready: "delivered",
};
const disk: Record<string, string> = {
  pending: "Загрузка на Диск",
  failed: "Ошибка синхронизации",
  synced: "Сохранено на Диске",
};
export function date(value: string) {
  return new Date(value).toLocaleString("ru-RU", {
    timeZone: "Asia/Krasnoyarsk",
    dateStyle: "short",
    timeStyle: "short",
  });
}
export type OrderRow = {
  id: number;
  status: string;
  full_name: string;
  created_at: string;
  unread: number;
};
type Details = OrderRow & {
  version: number;
  description: string;
  email: string;
  phone: string;
  rejection_reason?: string;
  customer_id: number;
  disk_status: string;
  customer_folder?: string;
  order_folder?: string;
  files: { id: string; name: string; message_id: number | null }[];
  items: { name: string; quantity: number }[];
  offers: { id: number; price_kopecks: number; lead_time: string; comment?: string; status: string }[];
};
type Message = { id: number; text: string; created_at: string; is_admin: boolean };
type Props = {
  id: number;
  admin: boolean;
  back: () => void;
  viewCustomer: (id: number) => Promise<void>;
};

export function OrderView({ id, admin, back, viewCustomer }: Props) {
  const path = "orders/" + id;
  const [order, setOrder] = useState<Details>();
  const [messages, setMessages] = useState<Message[]>([]);
  const [error, setError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [revision, setRevision] = useState(0);
  const key = useRef("");
  const last = useRef(0);
  const read = useRef(0);
  const chat = useRef<HTMLElement>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        if (document.visibilityState === "visible") {
          const updates: Message[] = [];
          let cursor = last.current;
          while (active) {
            const page = await api<Message[]>(path + "/messages?after_id=" + cursor);
            updates.push(...page);
            if (page.length < 100) break;
            cursor = page.at(-1)!.id;
          }
          const detail = await api<Details>(path);
          if (!active) return;
          if (updates.length) {
            last.current = updates.at(-1)!.id;
            setMessages((previous) => [...previous, ...updates]);
          }
          setOrder(detail);
          setRefreshError("");
        }
      } catch (e) {
        if (active) setRefreshError(errorText(e));
      } finally {
        if (active) timer = setTimeout(refresh, 5000);
      }
    }
    refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [path, revision]);

  useEffect(() => {
    const target = chat.current?.querySelector(".message:last-of-type");
    const latest = messages.at(-1)?.id;
    if (!target || !latest || latest <= read.current) return;
    const mark = () => {
      if (
        document.visibilityState === "visible" &&
        target.getBoundingClientRect().top < innerHeight &&
        target.getBoundingClientRect().bottom > 0
      ) {
        post(path + "/read/" + latest, {})
          .then(() => {
            read.current = latest;
          })
          .catch(() => {});
      }
    };
    const observer = new IntersectionObserver(mark);
    observer.observe(target);
    document.addEventListener("visibilitychange", mark);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", mark);
    };
  }, [messages, path]);

  async function mutate(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      setRevision((n) => n + 1);
      setDeclining(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    if (!(data.get("files") as File).name) data.delete("files");
    mutate(async () => {
      key.current ||= crypto.randomUUID();
      await upload(path + "/messages", data, key.current);
      key.current = "";
      form.reset();
    });
  }

  function files(messageId: number | null) {
    return order?.files
      .filter((f) => f.message_id === messageId)
      .map((f) => (
        <a key={f.id} className="file" href={"/api/v1/files/" + f.id} download>
          {f.name}
        </a>
      ));
  }
  const offer = order?.offers.at(-1);
  function decision(accepted: boolean, comment = "") {
    if (offer) mutate(() => post(path + "/offers/" + offer.id + "/decision", { accepted, comment }));
  }
  const version = order?.version;
  const status = order?.status || "";
  return (
    <>
      <button className="action" onClick={back}>
        ← К списку заказов
      </button>
      {order && (
        <>
          <div className="row">
            <h1>Заказ №{id}</h1>
            <strong>{labels[status]}</strong>
            <a href="#chat">Перейти к чату</a>
          </div>
          <section className="box">
            <h2>{order.full_name}</h2>
            <p>
              {order.phone} · {order.email}
            </p>
            {admin && (
              <button className="action" onClick={() => viewCustomer(order.customer_id)}>
                Все заказы клиента
              </button>
            )}
            <p>{order.description}</p>
            {order.items.map((item, i) => (
              <div key={i}>
                {item.name} — {item.quantity} шт.
              </div>
            ))}
            {files(null)}
            {order.rejection_reason && <p>Причина отказа — {order.rejection_reason}</p>}
            {admin && (
              <div className="row">
                {disk[order.disk_status] && <span>{disk[order.disk_status]}</span>}
                {order.customer_folder && (
                  <a target="_blank" rel="noreferrer" href={order.customer_folder}>
                    Папка клиента ↗
                  </a>
                )}
                {order.order_folder && (
                  <a target="_blank" rel="noreferrer" href={order.order_folder}>
                    Папка заказа ↗
                  </a>
                )}
                {order.disk_status === "failed" && (
                  <button
                    className="action"
                    disabled={busy}
                    onClick={() => mutate(() => post(path + "/sync", {}))}
                  >
                    Повторить загрузку
                  </button>
                )}
              </div>
            )}
          </section>
          {offer && (
            <section className="box" key={offer.id}>
              <h2>Предложение</h2>
              <p>
                {(offer.price_kopecks / 100).toLocaleString("ru-RU")} ₽ · {offer.lead_time}
              </p>
              {offer.comment && <p>{offer.comment}</p>}
              {!admin && status === "offered" && (
                <>
                  <div className="row">
                    <button disabled={busy} className="primary" onClick={() => decision(true)}>
                      Принять
                    </button>
                    <button disabled={busy} onClick={() => setDeclining(!declining)}>
                      {declining ? "Отмена" : "Отклонить"}
                    </button>
                  </div>
                  {declining && (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        decision(false, String(new FormData(event.currentTarget).get("comment")));
                      }}
                    >
                      <textarea
                        name="comment"
                        aria-label="Комментарий к отказу"
                        placeholder="Введите комментарий или оставьте поле пустым"
                        maxLength={2000}
                      />
                      <button disabled={busy} className="primary">
                        Подтвердить отказ
                      </button>
                    </form>
                  )}
                </>
              )}
            </section>
          )}
          {admin && (
            <fieldset disabled={busy}>
              {next[status] && (
                <button
                  className="primary"
                  onClick={() => mutate(() => post(path + "/status", { version, status: next[status] }))}
                >
                  {labels[next[status]]}
                </button>
              )}
              {["review", "offered", "declined"].includes(status) && (
                <form
                  key={version}
                  className="box"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const data = new FormData(event.currentTarget);
                    mutate(() =>
                      post(path + "/offers", {
                        version,
                        price_kopecks: Math.round(Number(data.get("price")) * 100),
                        lead_time: data.get("time"),
                      }),
                    );
                  }}
                >
                  <h3>Новое предложение</h3>
                  <label>
                    Стоимость, ₽<input name="price" type="number" step="0.01" min="0.01" required />
                  </label>
                  <label>
                    Срок изготовления
                    <input name="time" required maxLength={200} />
                  </label>
                  <button className="primary">Отправить предложение</button>
                </form>
              )}
              {["pending", "review", "declined"].includes(status) && (
                <details>
                  <summary>Отказать в изготовлении</summary>
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      const reason = new FormData(event.currentTarget).get("reason");
                      mutate(() => post(path + "/status", { version, status: "rejected", reason }));
                    }}
                  >
                    <label>
                      Причина отказа
                      <input name="reason" required maxLength={2000} />
                    </label>
                    <button className="primary">Подтвердить отказ</button>
                  </form>
                </details>
              )}
            </fieldset>
          )}
          <section ref={chat} id="chat" className="box">
            <h2>Чат по заказу</h2>
            {messages.map((m) => (
              <div key={m.id} className="message">
                <strong>{m.is_admin ? "SlyWork" : "Заказчик"}</strong> · {date(m.created_at)}
                <p>{m.text}</p>
                {files(m.id)}
              </div>
            ))}
            <form onSubmit={send}>
              <fieldset disabled={busy}>
                <textarea
                  name="text"
                  aria-label="Сообщение"
                  placeholder="Ваше сообщение"
                  maxLength={5000}
                />
                <input type="file" aria-label="Вложения" name="files" multiple />
                <button className="primary">Отправить сообщение</button>
              </fieldset>
            </form>
          </section>
        </>
      )}
      {(error || refreshError) && (
        <p role="alert" className="error">
          {error || refreshError}
        </p>
      )}
    </>
  );
}
