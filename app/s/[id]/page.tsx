import type { Metadata } from "next";
import Viewer from "@/components/Viewer";

// Link previews show only this generic text: the server has nothing else to show.
export const metadata: Metadata = {
  title: "You got a snap · blink",
  description: "An end-to-end encrypted snap you can view once.",
  robots: { index: false, follow: false },
};

export default async function SnapPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Viewer id={id} />;
}
