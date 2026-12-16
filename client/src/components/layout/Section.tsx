import * as React from "react";
import { cn } from "@/lib/utils";

const WIDTHS = {
  narrow: "max-w-3xl",
  default: "max-w-5xl",
  wide: "max-w-7xl",
} as const;

export type ContainerWidth = keyof typeof WIDTHS;

/** One centred column with the site's single horizontal gutter. */
export function Container({
  width = "default",
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { width?: ContainerWidth }) {
  return <div className={cn("mx-auto w-full px-6", WIDTHS[width], className)} {...props} />;
}

type SectionTone = "plain" | "muted" | "inverse";

const TONES: Record<SectionTone, string> = {
  plain: "bg-background text-foreground",
  muted: "bg-muted text-foreground",
  inverse: "bg-surface-inverse text-surface-inverse-foreground",
};

/** A page band with one vertical rhythm. Pass `width` to size the inner column. */
export function Section({
  tone = "plain",
  width = "default",
  className,
  containerClassName,
  children,
  ...props
}: React.HTMLAttributes<HTMLElement> & {
  tone?: SectionTone;
  width?: ContainerWidth;
  containerClassName?: string;
}) {
  return (
    <section className={cn("py-16 sm:py-20", TONES[tone], className)} {...props}>
      <Container width={width} className={containerClassName}>
        {children}
      </Container>
    </section>
  );
}
