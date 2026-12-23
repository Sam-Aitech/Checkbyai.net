import type { ReactNode } from "react";
import { Container } from "@/components/layout/Section";
import { cn } from "@/lib/utils";

interface ArchitecturalHeroHeaderProps {
  title: ReactNode;
  lead?: ReactNode;
  plate?: "s1" | "s2" | "s4" | "s5";
  align?: "left" | "center";
  headingRole?: "type-display" | "type-h1";
  children?: ReactNode;
  className?: string;
}

export default function ArchitecturalHeroHeader({
  title,
  lead,
  plate = "s5",
  align = "left",
  headingRole = "type-h1",
  children,
  className,
}: ArchitecturalHeroHeaderProps) {
  const centered = align === "center";

  return (
    <header
      data-arch-hero
      className={cn(
        "relative overflow-hidden border-b border-surface-inverse-border bg-surface-inverse text-surface-inverse-foreground",
        className,
      )}
    >
      <img
        src={`/assets/layers/${plate}-scene-3840.webp`}
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-25 select-none"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-surface-inverse/75"
      />
      <Container className={cn("relative z-10 py-12 sm:py-16", centered && "text-center")}>
        <div className={cn("max-w-3xl", centered && "mx-auto")}>
          <h1
            className={
              headingRole === "type-display"
                ? "type-display break-words text-surface-inverse-foreground"
                : "type-h1 break-words text-surface-inverse-foreground"
            }
          >
            {title}
          </h1>
          {lead && (
            <p className={cn("type-lead mt-4 max-w-2xl text-surface-inverse-muted", centered && "mx-auto")}>
              {lead}
            </p>
          )}
          {children && <div className="mt-6">{children}</div>}
        </div>
      </Container>
    </header>
  );
}
