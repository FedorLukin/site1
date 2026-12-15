"use client";

import { useEffect, useState, useMemo, type ComponentType } from "react";
import { createApi, PortalContext, usePortal, errorText, type Profile } from "../../api";
import { OrderButton } from "../../storefront";
import { OrderView, type OrderRow, StatusProgress, date, labels, pieces } from "./order";
import {
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  ChevronRight,
  LogOut,
  PackageOpen,
} from "lucide-react";
import "./account.css";
import { ChatButton, ChatDrawer } from "./chat";

type OrderCounts = {
  current: number;
  archive: number;
  by_status?: Record<string, number>;
};

function Inbox({ profile }: { profile: Profile }) {
  const { api } = usePortal();
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [bucket, setBucket] = useState<"current" | "archive">("current");
  const [counts, setCounts] = useState<OrderCounts>();
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState("desc");
  const [offset, setOffset] = useState(0);
  const [customer, setCustomer] = useState<number>();
  const [contact, setContact] = useState<Profile>();
  const [error, setError] = useState("");
  const [chatId, setChatId] = useState<number>();
  const [selected, setSelected] = useState<number>();
  useEffect(() => {
    const id = Number(new URLSearchParams(location.search).get("order"));
    if (Number.isSafeInteger(id) && id > 0) setSelected(id);
  }, []);
  function selectOrder(id?: number) {
    setSelected(id);
    history.replaceState(null, "", location.pathname + (id ? "?order=" + id : ""));
  }
  useEffect(() => {
    if (selected || chatId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    setLoading(true);
    async function refresh() {
      try {
        const params = new URLSearchParams({ bucket, sort, offset: String(offset) });
        if (customer) params.set("customer_id", String(customer));
        if (status) params.set("status", status);
        const rows = await api<OrderCounts & { orders: OrderRow[] }>("orders?" + params);
        if (active) {
          if (!rows.orders.length && offset > 0) {
            setOffset(Math.max(0, offset - 50));
            return;
          }
          setOrders(rows.orders);
          setCounts({ current: rows.current, archive: rows.archive, by_status: rows.by_status });
          setError("");
        }
      } catch (e) {
        if (active) {
          setError(errorText(e));
          setOrders([]);
        }
      } finally {
        if (active) {
          setLoading(false);
          timer = setTimeout(refresh, 15000);
        }
      }
    }
    refresh();

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [selected, chatId, bucket, status, sort, offset, customer, api]);
  async function viewCustomer(id: number) {
    try {
      const data = await api<Profile>("customers/" + id);
      setContact(data);
      setCustomer(id);
      setOffset(0);
      setCounts(undefined);
      setBucket("current");
      setStatus("");
      setOrders([]);
      selectOrder();
    } catch (e) {
      setError(errorText(e));
    }
  }
  const total = status ? counts?.by_status?.[status] : counts?.[bucket];
  if (selected)
    return (
      <OrderView
        key={selected}
        id={selected}
        admin={profile.admin}
        back={() => selectOrder()}
        viewCustomer={viewCustomer}
      />
    );
  return (
    <>
      <div className="row">
        <h1>{customer ? "Заказы клиента" : profile.admin ? "Все заказы" : "Мои заказы"}</h1>
        {!profile.admin && <OrderButton create />}
      </div>
      {customer && contact && (
        <section className="box">
          <h3>{contact.full_name}</h3>
          <p>
            {contact.email} · {contact.phone}
          </p>
          <button
            className="add"
            onClick={() => {
              setContact(undefined);
              setCustomer(undefined);
              setOffset(0);
              setOrders([]);
              setCounts(undefined);
              setBucket("current");
              setStatus("");
            }}
          >
            Все заказы
          </button>
        </section>
      )}
      <section className="orderList" aria-label="Список заказов">
        <div className="listTop">
          <div className="buckets" role="group" aria-label="Раздел заказов">
            {(["current", "archive"] as const).map((key) => (
              <button
                key={key}
                aria-pressed={bucket === key}
                onClick={() => {
                  setBucket(key);
                  setStatus("");
                  setOffset(0);
                }}
              >
                {key === "current" ? "Текущие" : "Архив"} <span>{counts?.[key] ?? "…"}</span>
              </button>
            ))}
          </div>
          <button
            className="sortToggle"
            onClick={() => {
              setSort(sort === "desc" ? "asc" : "desc");
              setOffset(0);
            }}
          >
            {sort === "desc" ? (
              <>
                <ArrowDownWideNarrow size={19} />
                Сначала новые
              </>
            ) : (
              <>
                <ArrowUpWideNarrow size={19} />
                Сначала старые
              </>
            )}
          </button>
        </div>
        {profile.admin && (
          <div className="staffFilters" role="group" aria-label="Фильтр по статусу">
            {["", ...Object.keys(labels)].map((key) => {
              const isArchived = key === "delivered" || key === "rejected";
              if (key && isArchived !== (bucket === "archive")) return null;
              const count = counts?.by_status?.[key] ?? 0;
              if (key && !count && status !== key) return null;
              return (
                <button
                  key={key}
                  aria-pressed={status === key}
                  onClick={() => {
                    setStatus(key);
                    setOffset(0);
                  }}
                >
                  {key ? labels[key] + " · " + count : "Все статусы"}
                </button>
              );
            })}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {loading ? (
          <div className="quiet" role="status">
            Загрузка заказов…
          </div>
        ) : !orders.length && !error ? (
          <div className="quiet">
            <PackageOpen size={34} strokeWidth={1.5} />
            {status
              ? "Нет заказов с выбранным статусом"
              : bucket === "current"
                ? "Пока нет текущих заказов"
                : "В архиве пока нет заказов"}
          </div>
        ) : (
          orders.map((row) => (
            <div key={row.id} className="orderRow">
              <button className="orderInfo" onClick={() => selectOrder(row.id)}>
                <span>
                  <strong>Заказ №{row.id}</strong> <ChevronRight size={17} />
                </span>
                {profile.admin && <span>{row.full_name}</span>}
                <small>
                  {date(row.created_at)} · {pieces(row.quantity)}
                </small>
              </button>
              <StatusProgress status={row.status} />
              <ChatButton unread={row.unread} open={() => setChatId(row.id)} />
            </div>
          ))
        )}
      </section>
      {chatId && (
        <ChatDrawer id={chatId} admin={profile.admin} close={() => setChatId(undefined)} />
      )}
      <div className="row">
        {offset > 0 && <button onClick={() => setOffset(offset - 50)}>Назад</button>}
        {total !== undefined && offset + 50 < total && (
          <button onClick={() => setOffset(offset + 50)}>Дальше</button>
        )}
      </div>
    </>
  );
}

type SignInForm = ComponentType<{ onLogin: (user: Profile) => void }>;
export function Portal({ prefix = "", signIn: SignIn }: { prefix?: string; signIn: SignInForm }) {
  const [profile, setProfile] = useState<Profile | null>();
  const [error, setError] = useState("");
  const client = useMemo(() => createApi(prefix, () => setProfile(null)), [prefix]);
  const { api, post } = client;
  useEffect(() => {
    api<Profile>("auth/me")
      .then(setProfile)
      .catch(() => setProfile(null));
  }, [api]);
  async function logout() {
    try {
      await post("auth/logout", {});
      setProfile(null);
      setError("");
      history.replaceState(null, "", location.pathname);
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <PortalContext.Provider value={client}>
      <main className="wrap workspace">
        {profile === undefined ? (
          <p>Загрузка…</p>
        ) : profile ? (
          <>
            <div className="sessionBar">
              <span>{profile.admin ? "Рабочий кабинет" : "Личный кабинет"}</span>
              <button className="action" onClick={logout}>
                <LogOut size={17} /> Выйти
              </button>
            </div>
            {error && <p role="alert">{error}</p>}
            <Inbox profile={profile} />
          </>
        ) : (
          <SignIn onLogin={setProfile} />
        )}
      </main>
    </PortalContext.Provider>
  );
}
