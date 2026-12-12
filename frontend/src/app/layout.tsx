import type { Metadata } from "next";
import "@fontsource-variable/manrope";
import "./globals.css";
import { Storefront } from "../storefront";
import { company } from "../content";

export const metadata: Metadata = {
  title: "Токарная и фрезерная обработка на ЧПУ в Красноярске | " + company.name,
  description:
    "Изготовление деталей по чертежам и 3D-моделям в Красноярске. Примеры токарных и фрезерных работ с ценами за партию.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>
        <Storefront>{children}</Storefront>
      </body>
    </html>
  );
}
