"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Menu,
  Phone,
  UserRound,
  X,
  Pause,
  Play,
  Plus,
} from "lucide-react";
import { company, services, works, type Work } from "./content";
import { OrderDraft } from "./order-draft";

type Panel = "order" | Work;
const OpenPanel = createContext<(panel: Panel) => void>(() => {});
const links = [
  ["/", "Главная"],
  ["/#services", "Услуги"],
  ["/works", "Примеры работ"],
  ["/contacts", "Контакты"],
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

export function OrderButton({ create = false }: { create?: boolean }) {
  const open = useContext(OpenPanel);
  return (
    <button className={create ? "primary newOrder" : "primary"} onClick={() => open("order")}>
      {create ? (
        <>
          <Plus size={19} />
          Создать новый
        </>
      ) : (
        <>
          Оформить заказ <ArrowRight size={20} />
        </>
      )}
    </button>
  );
}

function Header() {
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
        <Link href="/account" className="account" aria-label="Личный кабинет">
          <UserRound size={18} />
          <span>Личный кабинет</span>
        </Link>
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
            {links.map(([href, label]) => (
              <Link key={href} href={href}>
                {label}
              </Link>
            ))}
          </nav>
          <div>
            <button onClick={() => open("order")}>Оформить заказ</button>
            <Link href="/account">Личный кабинет</Link>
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

export function Storefront({ children }: { children: ReactNode }) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (panel) dialog.current?.showModal();
  }, [panel]);
  const closeButton = (
    <button
      type="button"
      className="close"
      aria-label="Закрыть"
      onClick={() => dialog.current?.close()}
    >
      <X size={20} />
    </button>
  );
  return (
    <OpenPanel.Provider value={setPanel}>
      <div className="siteFrame">
        <Header />
        {children}
        <Footer />
      </div>
      <dialog
        className="storeDialog"
        ref={dialog}
        aria-labelledby="panel-title"
        onClose={() => setPanel(null)}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <div className="panel">
          {panel === "order" ? (
            <OrderDraft closeButton={closeButton} />
          ) : (
            <>
              {closeButton}
              {panel && <WorkDetails work={panel} />}
            </>
          )}
        </div>
      </dialog>
    </OpenPanel.Provider>
  );
}

function WorkCard({ work, hidden = false }: { work: Work; hidden?: boolean }) {
  const open = useContext(OpenPanel);
  return (
    <button className="card" inert={hidden} onClick={() => open(work)}>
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
        <ArrowUpRight size={21} />
      </span>
      <span className="material">
        {work.material} · {work.quantity} шт.
      </span>
      <strong>{work.price}</strong>
    </button>
  );
}

export function Portfolio({ full = false }: { full?: boolean }) {
  const [filter, setFilter] = useState(-1);
  if (!full) return <Carousel />;
  const filters = services.filter((_, index) => works.some((w) => w.service === index));
  return (
    <section className="wrap portfolio" id="works">
      <div className="sectionTop">
        <h1>Примеры работ</h1>
      </div>
      <div className="filters">
        {[null, ...filters].map((service) => {
          const index = service ? services.indexOf(service) : -1;
          return (
            <button key={index} aria-pressed={filter === index} onClick={() => setFilter(index)}>
              {service?.title ?? "Все"}
            </button>
          );
        })}
      </div>
      <div className="cards" aria-live="polite">
        {works
          .filter((w) => filter === -1 || w.service === filter)
          .map((work) => (
            <WorkCard key={work.photo} work={work} />
          ))}
      </div>
    </section>
  );
}

function Carousel() {
  const [first, setFirst] = useState(0);
  const [count, setCount] = useState(3);
  const [paused, setPaused] = useState(false);
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);
  const [visible, setVisible] = useState(false);
  const [reduce, setReduce] = useState(false);
  const section = useRef<HTMLElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const moving = useRef(false);
  useEffect(() => {
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const small = matchMedia("(max-width: 700px)");
    const medium = matchMedia("(max-width: 1000px)");
    function update() {
      setReduce(motion.matches);
      setCount(small.matches ? 1 : medium.matches ? 2 : 3);
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(section.current!);
    update();
    const media = [motion, small, medium];
    media.forEach((m) => m.addEventListener("change", update));
    return () => {
      observer.disconnect();
      media.forEach((m) => m.removeEventListener("change", update));
    };
  }, []);
  function move(step: number) {
    const row = track.current;
    if (!row || moving.current) return;
    const advance = () => setFirst((index) => (index + step + works.length) % works.length);
    if (reduce) {
      advance();
      return;
    }
    const shift =
      (row.children[1] as HTMLElement).offsetLeft - (row.children[0] as HTMLElement).offsetLeft;
    moving.current = true;
    const slide = row.animate([{ translate: "0px" }, { translate: -step * shift + "px" }], {
      duration: 480,
      easing: "cubic-bezier(.22,.7,.2,1)",
    });
    slide.onfinish = () => {
      moving.current = false;
      advance();
    };
  }
  useEffect(() => {
    if (!visible || paused || reduce || hover || focused) return;
    const timer = setInterval(() => {
      if (!document.hidden && !document.querySelector("dialog[open]") && touch.current === null)
        move(1);
    }, 5200);
    return () => clearInterval(timer);
  }, [visible, paused, reduce, hover, focused, first]);
  return (
    <section
      className="wrap portfolio"
      id="works"
      ref={section}
      aria-label="Примеры работ"
      aria-roledescription="Карусель"
    >
      <div className="sectionTop">
        <h2>Примеры работ</h2>
        <div className="controls">
          <Link href="/works">
            Все работы <ArrowUpRight size={19} />
          </Link>
          <button aria-label="Предыдущая работа" onClick={() => move(-1)}>
            <ArrowLeft />
          </button>
          {!reduce && (
            <button
              aria-label={paused ? "Продолжить прокрутку" : "Приостановить прокрутку"}
              onClick={() => setPaused((v) => !v)}
            >
              {paused ? <Play size={16} /> : <Pause size={16} />}
            </button>
          )}
          <button aria-label="Следующая работа" onClick={() => move(1)}>
            <ArrowRight />
          </button>
        </div>
      </div>
      <div
        className="showcase"
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") setHover(true);
        }}
        onPointerLeave={() => setHover(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onTouchStart={(e) => {
          touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        }}
        onTouchCancel={() => (touch.current = null)}
        onTouchEnd={(e) => {
          if (touch.current === null) return;
          const delta = e.changedTouches[0].clientX - touch.current.x;
          if (
            Math.abs(delta) > 50 &&
            Math.abs(delta) > Math.abs(e.changedTouches[0].clientY - touch.current.y)
          )
            move(delta < 0 ? 1 : -1);
          touch.current = null;
        }}
      >
        <div className="slideTrack" ref={track}>
          {[-1, 0, 1, 2, 3].map((offset) => {
            const work = works[(first + offset + works.length) % works.length];
            return <WorkCard work={work} key={work.photo} hidden={offset < 0 || offset >= count} />;
          })}
        </div>
      </div>
    </section>
  );
}
