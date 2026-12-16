import { Section } from "@/components/layout/Section";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { HOME_FAQ } from "@/lib/homeFaq";

export default function HomeFaq() {
  return (
    <Section aria-labelledby="faq-title" width="narrow">
      <h2 id="faq-title" className="type-h2">
        Common questions
      </h2>
      <Accordion type="single" collapsible className="mt-8 border-t border-border">
        {HOME_FAQ.map((item) => (
          <AccordionItem key={item.id} value={item.id} className="border-border">
            <AccordionTrigger className="min-h-11 text-left text-base font-semibold text-foreground hover:no-underline">{item.q}</AccordionTrigger>
            <AccordionContent className="type-body pb-5 text-muted-foreground">{item.a}</AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </Section>
  );
}
