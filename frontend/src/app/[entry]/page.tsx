import { notFound } from "next/navigation";
import { StaffArea } from "./staff-area";

export const dynamic = "force-dynamic";
export const metadata = { title: "SlyWork", robots: { index: false, follow: false } };

export default async function PrivatePage({ params }: { params: Promise<{ entry: string }> }) {
  const { entry } = await params;
  if (!process.env.STAFF_PATH || entry !== process.env.STAFF_PATH) notFound();
  return <StaffArea prefix={"/" + entry} />;
}
