"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, Menu, Phone, UserRound, X } from "lucide-react";
import { company, services, works, type Work } from "./content";
import { OrderDraft } from "./order-draft";

type Panel = "account" | "order" | Work;
const OpenPanel = createContext<(panel: Panel) => void>(() => {});
const links = [
  ["/", "Главная"],
  ["/#services", "Услуги"],
  ["/works", "Примеры работ"],
  ["#contacts", "Контакты"],
];
const phoneLink = "tel:" + company.phone.replace(/[^+0-9]/g, "");

function Brand() {
  return (
    <Link href="/" className="brand">
      <span className="mark" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {company.name}
    </Link>
  );
}

export function OrderButton() {
  const open = useContext(OpenPanel);
  return (
    <button className="primary" onClick={() => open("order")}>
      Оформить заказ <ArrowRight size={20} />
    </button>
  );
}

function Header() {
  const open = useContext(OpenPanel);
  const [menu, setMenu] = useState(false);
  const path = usePathname();
  return (
    <header
      onKeyDown={(e) => {
        if (e.key === "Escape") setMenu(false);
      }}
    >
      <div
        className="wrap bar"
        onClick={(e) => {
          if ((e.target as Element).closest("a")) setMenu(false);
        }}
      >
        <Brand />
        <nav id="navigation" aria-label="Основное меню" className={menu ? "expanded" : ""}>
          {links.map(([href, label]) => (
            <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>
              {label}
            </Link>
          ))}
        </nav>
        <a className="phone" href={phoneLink}>
          <Phone size={18} />
          {company.phone}
        </a>
        <button
          className="account"
          aria-label="Личный кабинет"
          onClick={() => {
            setMenu(false);
            open("account");
          }}
        >
          <UserRound size={18} />
          <span>Личный кабинет</span>
        </button>
        <button
          className="menu"
          aria-label="Меню"
          aria-expanded={menu}
          aria-controls="navigation"
          onClick={() => setMenu(!menu)}
        >
          {menu ? <X /> : <Menu />}
        </button>
      </div>
    </header>
  );
}

function Footer() {
  const open = useContext(OpenPanel);
  return (
    <footer id="contacts">
      <div className="wrap">
        <div className="footerGrid">
          <div>
            <Brand />
            <p>Металлообработка в Красноярске</p>
          </div>
          <nav aria-label="Разделы сайта">
            {links.slice(0, 3).map(([href, label]) => (
              <Link key={href} href={href}>
                {label}
              </Link>
            ))}
          </nav>
          <div>
            <button onClick={() => open("order")}>Оформить заказ</button>
            <button onClick={() => open("account")}>Личный кабинет</button>
          </div>
          <address>
            <a href={phoneLink}>{company.phone}</a>
            <a href={"mailto:" + company.email}>{company.email}</a>
            <span>{company.city}</span>
          </address>
        </div>
        <small>
          © {new Date().getFullYear()} {company.name}
        </small>
      </div>
    </footer>
  );
}

function WorkDetails({ work }: { work: Work }) {
  return (
    <>
      <Image
        src={"/images/" + work.photo + ".webp"}
        alt={work.name}
        width={586}
        height={437}
        unoptimized
      />
      <h2 id="panel-title">{work.name}</h2>
      <p>
        {services[work.service].title} · {work.material}
      </p>
      <h3>
        {work.price} за {work.quantity} шт.
      </h3>
      <OrderButton />
    </>
  );
}

function PanelContent({ panel }: { panel: Panel }) {
  if (panel === "order") return <OrderDraft />;
  if (panel === "account")
    return (
      <>
        <h2 id="panel-title">Личный кабинет</h2>
        <p>
          Регистрация, история заказов и чат появятся после подключения сервера. Сейчас можно подготовить
          черновик заказа без регистрации.
        </p>
        <OrderButton />
      </>
    );
  return <WorkDetails work={panel} />;
}

export function Storefront({ children }: { children: ReactNode }) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (panel) dialog.current?.showModal();
  }, [panel]);
  return (
    <OpenPanel.Provider value={setPanel}>
      <Header />
      {children}
      <Footer />
      <dialog
        ref={dialog}
        aria-labelledby="panel-title"
        onClose={() => setPanel(null)}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <div className="panel">
          <button className="close" aria-label="Закрыть" onClick={() => dialog.current?.close()}>
            <X size={20} />
          </button>
          {panel && <PanelContent panel={panel} />}
        </div>
      </dialog>
    </OpenPanel.Provider>
  );
}

export function Portfolio({ full = false }: { full?: boolean }) {
  const open = useContext(OpenPanel);
  const [first, setFirst] = useState(0);
  const [filter, setFilter] = useState(-1);
  const visible = full
    ? works.filter((work) => filter === -1 || work.service === filter)
    : [0, 1, 2].map((offset) => works[(first + offset) % works.length]);
  function move(step: number) {
    setFirst((index) => (index + step + works.length) % works.length);
  }
  return (
    <section className="wrap portfolio" id="works">
      <div className="sectionTop">
        {full ? <h1>Примеры работ</h1> : <h2>Примеры работ</h2>}
        {!full && (
          <div className="controls">
            <Link href="/works">
              Все работы <ArrowUpRight size={19} />
            </Link>
            <button aria-label="Предыдущая работа" onClick={() => move(-1)}>
              <ArrowLeft />
            </button>
            <button aria-label="Следующая работа" onClick={() => move(1)}>
              <ArrowRight />
            </button>
          </div>
        )}
      </div>
      {full && (
        <div className="filters">
          {["Все", ...services.map((item) => item.title)].map((name, index) => (
            <button key={name} aria-pressed={filter === index - 1} onClick={() => setFilter(index - 1)}>
              {name}
            </button>
          ))}
        </div>
      )}
      <div className="cards" aria-live="polite">
        {visible.map((work) => (
          <button key={work.photo} className="card" onClick={() => open(work)}>
            <span className="photo">
              <Image
                src={"/images/" + work.photo + ".webp"}
                alt=""
                width={586}
                height={437}
                unoptimized
              />
            </span>
            <span className="cardTitle">
              {work.name}
              <ArrowUpRight size={22} />
            </span>
            <span className="material">
              {work.material} · {work.quantity} шт.
            </span>
            <strong>{work.price}</strong>
          </button>
        ))}
      </div>
    </section>
  );
}
