import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ArrowDown, FileText, MessageCircle, Paperclip, Send, X } from "lucide-react";
import { errorText, usePortal } from "../../api";
import "./chat.css";

type Message = {
  id: number;
  text: string;
  is_admin: boolean;
  created_at: string;
  files: { id: string; name: string; size: number }[];
};
type Page = { messages: Message[]; older: boolean; newer: boolean; last_read: number };
type Props = { id: number; admin: boolean; close: () => void };

const timeZone = "Asia/Krasnoyarsk";
const dateFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone,
});
const timeFormat = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone });

function sizeLabel(size: number) {
  return size < 1048576 ? Math.ceil(size / 1024) + " КБ" : (size / 1048576).toFixed(1) + " МБ";
}

export function ChatButton({ open, unread }: { open: () => void; unread: number }) {
  return (
    <button className="chatButton" onClick={open}>
      <MessageCircle size={18} />
      Открыть чат
      {unread > 0 && (
        <b aria-label={"Непрочитанных сообщений: " + unread}>{unread > 99 ? "99+" : unread}</b>
      )}
    </button>
  );
}

function Composer({ path, sent }: { path: string; sent: () => void }) {
  const { upload } = usePortal();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const key = useRef("");
  function changeFiles(next: File[]) {
    if (
      next.length > 20 ||
      next.some((file) => file.size > 200 * 1024 * 1024) ||
      next.reduce((size, file) => size + file.size, 0) > 500 * 1024 * 1024
    ) {
      setError("До 20 файлов по 200 МБ, всего до 500 МБ.");
      return;
    }
    key.current = "";
    setError("");
    setFiles(next);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (!text.trim() && !files.length)) return;
    setBusy(true);
    setError("");
    const data = new FormData();
    data.set("text", text);
    files.forEach((file) => data.append("files", file));
    try {
      key.current ||= crypto.randomUUID();
      await upload(path + "/messages", data, key.current);
      setText("");
      changeFiles([]);
      sent();
      requestAnimationFrame(() => editor.current?.focus());
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="composer" onSubmit={submit}>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy}>
        {files.length > 0 && (
          <div className="selectedFiles">
            {files.map((file, i) => (
              <div key={i}>
                <FileText size={16} />
                <span>
                  {file.name} · {sizeLabel(file.size)}
                </span>
                <button
                  type="button"
                  aria-label={"Убрать " + file.name}
                  onClick={() => changeFiles(files.filter((_, index) => index !== i))}
                >
                  <X size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="composeLine">
          <input
            hidden
            ref={input}
            type="file"
            aria-label="Вложения"
            multiple
            onChange={(event) => {
              changeFiles([...files, ...Array.from(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
          <button type="button" aria-label="Прикрепить файлы" onClick={() => input.current?.click()}>
            <Paperclip size={21} />
          </button>
          <textarea
            ref={editor}
            rows={1}
            placeholder="Сообщение…"
            aria-label="Сообщение"
            maxLength={5000}
            value={text}
            onChange={(event) => {
              key.current = "";
              setText(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <button
            type="submit"
            className="send"
            disabled={busy || (!text.trim() && !files.length)}
            aria-label="Отправить сообщение"
          >
            <Send size={19} />
          </button>
        </div>
        {busy && <span role="status">Отправляем…</span>}
      </fieldset>
    </form>
  );
}

export function ChatDrawer({ id, admin, close }: Props) {
  const path = "orders/" + id;
  const { api, post, download } = usePortal();
  const dialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [ready, setReady] = useState(false);
  const [older, setOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [firstUnread, setFirstUnread] = useState<number>();
  const [below, setBelow] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const last = useRef<number | null>(null);
  const read = useRef(0);
  const follow = useRef(true);
  const prependHeight = useRef<number | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let fetching = false;
    async function refresh() {
      if (fetching || document.hidden) return;
      fetching = true;
      clearTimeout(timer);
      try {
        let more = true;
        while (active && more) {
          const initial = last.current === null;
          const query = initial ? "" : "?after_id=" + last.current;
          const page = await api<Page>(path + "/chat" + query);
          if (!active) return;
          setError("");
          read.current = Math.max(read.current, page.last_read);
          if (initial) {
            setOlder(page.older);
            setReady(true);
            const unread = page.messages.find((m) => m.id > page.last_read && m.is_admin !== admin);
            setFirstUnread(unread?.id);
            last.current = 0;
          }
          if (page.messages.length) {
            last.current = page.messages.at(-1)!.id;
            setMessages((rows) => [...rows, ...page.messages]);
          }
          more = page.newer;
        }
      } catch (error) {
        if (active) setError(errorText(error));
      } finally {
        fetching = false;
        if (active) timer = setTimeout(refresh, 3000);
      }
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [api, path, admin, revision]);

  async function previous() {
    if (loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await api<Page>(path + "/chat?before_id=" + messages[0].id);
      const view = scroll.current;
      if (!view) return;
      prependHeight.current = view.scrollHeight - view.scrollTop;
      setMessages((rows) => [...page.messages, ...rows]);
      setOlder(page.older);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoadingOlder(false);
    }
  }

  const positioned = useRef(false);
  useLayoutEffect(() => {
    const view = scroll.current;
    if (!view || !messages.length) return;
    const divider = view.querySelector<HTMLElement>(".newMessages");
    if (prependHeight.current !== null) {
      view.scrollTop = view.scrollHeight - prependHeight.current;
      prependHeight.current = null;
    } else if (!positioned.current && divider) {
      view.scrollTop = divider.offsetTop - 12;
    } else if (follow.current) {
      view.scrollTop = view.scrollHeight;
    }
    positioned.current = true;
    follow.current = view.scrollHeight - view.clientHeight - view.scrollTop < 35;
    setBelow(!follow.current);
  }, [messages]);

  useEffect(() => {
    const root = scroll.current;
    if (!root || !messages.length) return;
    let active = true;
    let waiting = false;
    let retry: ReturnType<typeof setTimeout>;
    const visible = new Set<number>();
    async function markVisible() {
      if (!active || waiting || document.hidden || !dialog.current?.open || !visible.size) return;
      const through = Math.max(...visible);
      if (through <= read.current) return;
      waiting = true;
      try {
        await post(path + "/read/" + through, {});
        read.current = Math.max(read.current, through);
        waiting = false;
        markVisible();
      } catch {
        waiting = false;
        if (active) retry = setTimeout(markVisible, 3000);
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const messageId = Number((entry.target as HTMLElement).dataset.incoming);
          if (entry.isIntersecting && entry.intersectionRect.height > 0) visible.add(messageId);
          else visible.delete(messageId);
        }
        markVisible();
      },
      { root, threshold: 0.01 },
    );
    root.querySelectorAll("[data-incoming]").forEach((node) => observer.observe(node));
    document.addEventListener("visibilitychange", markVisible);
    return () => {
      active = false;
      observer.disconnect();
      clearTimeout(retry);
      document.removeEventListener("visibilitychange", markVisible);
    };
  }, [messages, path, post]);

  return (
    <dialog
      className="chatDrawer"
      ref={dialog}
      aria-labelledby="chat-title"
      onClose={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      <div className="chatShell">
        <div className="chatHeader">
          <span className="chatLogo">
            <MessageCircle size={22} />
          </span>
          <h2 id="chat-title">Чат по заказу №{id}</h2>
          <button aria-label="Закрыть чат" onClick={() => dialog.current?.close()}>
            <X size={23} />
          </button>
        </div>
        <div className="chatBody">
          <div
            className="conversation"
            ref={scroll}
            role="log"
            aria-label="Переписка"
            onScroll={(event) => {
              const el = event.currentTarget;
              follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 35;
              setBelow(!follow.current);
            }}
          >
            {older && (
              <button className="loadOlder" disabled={loadingOlder} onClick={previous}>
                Ранние сообщения
              </button>
            )}
            {!messages.length && !error && (
              <div className="emptyChat">
                <MessageCircle size={34} />
                {ready ? "Начните переписку по заказу" : "Загрузка…"}
              </div>
            )}
            {messages.map((m, i) => {
              const mine = m.is_admin === admin;
              const time = new Date(m.created_at);
              const day = dateFormat.format(time);
              return (
                <Fragment key={m.id}>
                  {(!i || dateFormat.format(new Date(messages[i - 1].created_at)) !== day) && (
                    <div className="chatDay">{day}</div>
                  )}
                  {m.id === firstUnread && <div className="newMessages">Новые сообщения</div>}
                  <div
                    className={mine ? "bubble mine" : "bubble"}
                    data-incoming={mine ? undefined : m.id}
                  >
                    {!mine && <strong>{m.is_admin ? "SlyWork" : "Заказчик"}</strong>}
                    {m.text && <p>{m.text}</p>}
                    {m.files.map((f) => (
                      <a key={f.id} href={download(f.id)} download>
                        <FileText size={18} />
                        <span>{f.name}</span>
                        <small>{sizeLabel(f.size)}</small>
                      </a>
                    ))}
                    <time dateTime={m.created_at}>{timeFormat.format(time)}</time>
                  </div>
                </Fragment>
              );
            })}
          </div>
          {below && (
            <button
              className="toBottom"
              aria-label="К последнему сообщению"
              onClick={() => {
                const view = scroll.current!;
                view.scrollTop = view.scrollHeight;
              }}
            >
              <ArrowDown size={18} />
            </button>
          )}
        </div>
        {error && (
          <p className="chatAlert" role="alert">
            {error}
          </p>
        )}
        <Composer
          path={path}
          sent={() => {
            follow.current = true;
            setRevision((n) => n + 1);
          }}
        />
      </div>
    </dialog>
  );
}
