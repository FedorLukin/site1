import { useEffect, useState } from "react";
import { FileText, Info, ArrowLeft } from "lucide-react";
import { ChatButton, ChatDrawer } from "./chat";
import { usePortal, errorText } from "../../api";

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
const steps: Record<string, [number, string]> = {
  pending: [1, "Заявку получили. Специалист скоро проверит чертежи и описание."],
  review: [2, "Проверяем документацию, подбираем технологию и рассчитываем стоимость."],
  offered: [3, "Стоимость и сроки готовы. Откройте заказ, чтобы ответить на предложение."],
  declined: [3, "Предложение отклонено. Новые условия можно обсудить в чате."],
  accepted: [4, "Условия согласованы. Идёт подготовка к производству."],
  in_progress: [5, "Изготавливаем детали по согласованной документации."],
  ready: [6, "Детали готовы. Согласуйте выдачу в чате."],
  delivered: [7, "Детали переданы заказчику. Переписка и файлы доступны в архиве."],
  rejected: [7, "Мастерская отказала в изготовлении. Причина указана в заказе."],
};
export function pieces(total: number) {
  const form = new Intl.PluralRules("ru").select(total);
  return (
    total.toLocaleString("ru-RU") +
    " " +
    (form === "one" ? "деталь" : form === "few" ? "детали" : "деталей")
  );
}
export function StatusProgress({ status }: { status: string }) {
  const [step, tip] = steps[status] ?? [0, "Уточните состояние заказа в чате."];
  const [show, setShow] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  return (
    <div className="orderProgress" data-status={status} data-hide={dismissed}>
      <button
        type="button"
        className="progressLabel"
        aria-expanded={show}
        aria-label={labels[status] + ". " + tip}
        onClick={() => {
          setShow(!show);
          setDismissed(show);
        }}
        onMouseLeave={() => setDismissed(false)}
        onBlur={() => {
          setShow(false);
          setDismissed(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setShow(false);
            setDismissed(true);
          }
        }}
      >
        {labels[status]}
        <Info size={15} />
      </button>
      <div className="tooltip" role="tooltip">
        {tip}
      </div>
      <div
        role="progressbar"
        aria-label="Этап заказа"
        aria-valuetext={labels[status]}
        aria-valuenow={step}
        aria-valuemax={7}
        className="meter"
      >
        {Array.from({ length: 7 }, (_, i) => (
          <i key={i} data-filled={i < step} />
        ))}
      </div>
    </div>
  );
}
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
  full_name?: string;
  quantity: number;
  created_at: string;
  unread: number;
};
type Details = Omit<OrderRow, "quantity"> & {
  version: number;
  description: string;
  email?: string;
  phone?: string;
  rejection_reason?: string;
  customer_id: number;
  disk_status: string;
  customer_folder?: string;
  order_folder?: string;
  files: { id: string; name: string; message_id: number | null }[];
  items: { name: string; quantity: number }[];
  offers: { id: number; price_kopecks: number; lead_time: string; comment?: string; status: string }[];
};
type Props = {
  id: number;
  admin: boolean;
  back: () => void;
  viewCustomer: (id: number) => Promise<void>;
};

export function OrderView({ id, admin, back, viewCustomer }: Props) {
  const path = "orders/" + id;
  const [order, setOrder] = useState<Details>();
  const [chatOpen, setChatOpen] = useState(false);
  const { api, post, download } = usePortal();
  const [error, setError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (chatOpen) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        if (document.visibilityState === "visible") {
          const detail = await api<Details>(path + "?include_chat_files=false");
          if (!active) return;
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
  }, [path, revision, api, chatOpen]);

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

  function files(messageId: number | null) {
    return order?.files
      .filter((f) => f.message_id === messageId)
      .map((f) => (
        <a key={f.id} className="file" href={download(f.id)} download>
          <FileText size={17} />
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
        <ArrowLeft size={17} /> К списку заказов
      </button>
      {order && (
        <>
          <div className="row orderTitle">
            <div>
              <h1>Заказ №{id}</h1>
              <div className="orderMeta">
                {date(order.created_at)} ·{" "}
                {pieces(order.items.reduce((n, item) => n + item.quantity, 0))}
              </div>
            </div>
            <StatusProgress status={status} />
            <ChatButton unread={order.unread} open={() => setChatOpen(true)} />
          </div>
          <section className="box orderDetails">
            {admin && (
              <div className="clientData">
                <h3>{order.full_name}</h3>
                <p>
                  {order.phone} · {order.email}
                </p>
                <button className="action" onClick={() => viewCustomer(order.customer_id)}>
                  Все заказы клиента
                </button>
              </div>
            )}
            <h2>Состав заказа</h2>
            {order.description && <p>{order.description}</p>}
            {order.items.map((item, i) => (
              <div className="partLine" key={i}>
                <span>{item.name}</span>
                <strong>{item.quantity.toLocaleString("ru-RU")} шт.</strong>
              </div>
            ))}
            {order.files.length > 0 && <div className="attachments">{files(null)}</div>}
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
            <section className="box terms" key={offer.id}>
              <h2>
                {offer.status === "declined"
                  ? "Отклонённое предложение"
                  : offer.status === "accepted"
                    ? "Согласованные условия"
                    : "Предложение"}
              </h2>
              <div className="priceLead">
                <div>
                  Стоимость за весь заказ
                  <strong>{(offer.price_kopecks / 100).toLocaleString("ru-RU")} ₽</strong>
                </div>
                <div>
                  Срок изготовления<strong>{offer.lead_time}</strong>
                </div>
              </div>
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
          {chatOpen && <ChatDrawer id={id} admin={admin} close={() => setChatOpen(false)} />}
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
