import Image from "next/image";
import { MapPin } from "lucide-react";
import { company, services } from "../content";
import { OrderButton, Portfolio, Storefront } from "../storefront";

export default function Home() {
  return (
    <Storefront>
      <main>
        <section className="hero">
          <Image src="/images/machining.webp" alt="" fill preload unoptimized />
          <div className="wrap">
            <div className="location">
              <MapPin size={17} />
              {company.city}
            </div>
            <h1>
              Токарная и фрезерная
              <br /> обработка на <span>ЧПУ</span>
            </h1>
            <p>
              Изготавливаем детали из стали и цветных металлов по вашим чертежам, эскизам и 3D-моделям.
            </p>
            <div className="actions">
              <OrderButton />
              <span>
                Минимальный заказ <strong>от {company.minimum}</strong>
              </span>
            </div>
          </div>
        </section>
        <Portfolio />
        <section className="services" id="services">
          <div className="wrap">
            <h2>Услуги</h2>
            <div className="serviceGrid">
              {services.map((service) => (
                <article key={service.photo}>
                  <div className="servicePhoto">
                    <Image
                      src={"/images/" + service.photo + ".webp"}
                      alt=""
                      width={900}
                      height={441}
                      unoptimized
                    />
                  </div>
                  <h3>{service.title}</h3>
                  <p>{service.description}</p>
                </article>
              ))}
            </div>
            <aside className="estimate">
              <div>
                <h3>Нужен чертёж детали?</h3>
                <p>Снимем размеры с образца, подготовим 3D-модель и конструкторскую документацию.</p>
              </div>
              <OrderButton />
            </aside>
          </div>
        </section>
      </main>
    </Storefront>
  );
}
