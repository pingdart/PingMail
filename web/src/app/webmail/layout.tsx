import type { ReactNode } from "react";
import { AppWorkspace } from "@/components/AppWorkspace";

export default function WebmailLayout({ children }: { children: ReactNode }) {
  return <AppWorkspace initialMode="webmail">{children}</AppWorkspace>;
}
