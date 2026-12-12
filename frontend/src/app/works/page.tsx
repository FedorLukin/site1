import { Portfolio } from "../../storefront";
import { company } from "../../content";

export const metadata = { title: "Примеры работ | " + company.name };

export default function WorksPage() {
  return (
    <main>
      <Portfolio full />
    </main>
  );
}
