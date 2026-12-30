import type { ReactNode } from "react";
import { AppWorkspace } from "@/components/AppWorkspace";

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <AppWorkspace initialMode="admin">{children}</AppWorkspace>;
}
