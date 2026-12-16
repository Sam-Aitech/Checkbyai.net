import * as React from "react";
import { motion } from "framer-motion";
import { useInView } from "react-intersection-observer";
import { Check, X } from "lucide-react";
import { spring } from "@/lib/animations";
import { cn } from "@/lib/utils";

export interface PlanCardShellProps {
  index?: number;
  name: string;
  description: string;
  price: string;
  /** Text after the price (already formatted, e.g. "/year"). Empty string for none. */
  periodLabel: string;
  features: string[];
  notIncluded?: string[];
  icon: React.ComponentType<{ className?: string }>;
  popular?: boolean;
  popularLabel?: string;
  /** The plan the buyer chose before signing in; marked so they can pick up where they left off. */
  highlighted?: boolean;
  /** Rendered under the features (e.g. a bundle note). */
  extra?: React.ReactNode;
  dataPlan?: string;
  /** The action area: the page owns checkout logic, test ids and aria labels. */
  children: React.ReactNode;
}

/** One frame for every plan card on the site, so Alert and CoS plans look like the same product. */
export default function PlanCardShell({
  index = 0,
  name,
  description,
  price,
  periodLabel,
  features,
  notIncluded,
  icon: Icon,
  popular,
  popularLabel = "Most popular",
  highlighted,
  extra,
  dataPlan,
  children,
}: PlanCardShellProps) {
  const [ref, inView] = useInView({ triggerOnce: true, threshold: 0.15 });

  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, y: 24 }}
      animate={inView ? { opacity: 1, y: 0 } : { opacity: 0, y: 24 }}
      transition={{ ...spring, delay: Math.min(index * 0.06, 0.18) }}
      data-plan={dataPlan}
      aria-current={highlighted ? "true" : undefined}
      className={cn(
        "relative flex flex-col overflow-hidden rounded-lg border bg-card text-card-foreground",
        popular || highlighted ? "border-primary" : "border-border",
        highlighted && "ring-2 ring-primary",
      )}
    >
      {popular && (
        <span className="type-caption absolute right-4 top-4 rounded-md bg-primary px-2 py-1 uppercase text-primary-foreground">{popularLabel}</span>
      )}

      <div className="p-6 pb-4">
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Icon className="h-5 w-5" />
        </div>
        <h3 className="type-h3">{name}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>

      <div className="flex-grow px-6 pb-6">
        <p className="mb-6 flex items-baseline gap-1">
          <span className="type-h1 tabular-nums">{price}</span>
          <span className="text-sm text-muted-foreground">{periodLabel}</span>
        </p>

        <ul className="space-y-2">
          {features.map((feature, i) => (
            <li key={i} className="flex items-start gap-2 text-sm text-foreground">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
              <span>{feature}</span>
            </li>
          ))}
          {notIncluded?.map((feature, i) => (
            <li key={`not-${i}`} className="flex items-start gap-2 text-sm text-muted-foreground">
              <X className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="line-through">{feature}</span>
            </li>
          ))}
        </ul>
        {extra}
      </div>

      <div className="mt-auto p-6 pt-0">{children}</div>
    </motion.div>
  );
}
