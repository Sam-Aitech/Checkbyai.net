import { buildArticleSchema, buildFaqSchema, buildHowToSchema, buildPageSchema } from "./structuredData";

export function buildCheckFakeCosSchema() {
  return buildPageSchema([
    buildArticleSchema(
      "5 Signs Your Certificate of Sponsorship Might Be Fake",
      "How to spot a fake UK Certificate of Sponsorship. Learn the 5 warning signs of a fraudulent CoS document and what to do if you suspect yours isn't genuine.",
      "/check-fake-cos",
    ),
    buildHowToSchema("How to Check if Your Certificate of Sponsorship Is Fake", [
      { name: "Check the official sponsor register", text: "Verify that the sponsoring employer appears on the Home Office register of licensed sponsors on gov.uk." },
      { name: "Look for formatting inconsistencies", text: "Compare the document layout, fonts, and spacing against known genuine CoS documents for any irregularities." },
      { name: "Examine the PDF metadata", text: "Check whether the PDF was created using official UKVI systems or consumer software such as Word or Photoshop." },
      { name: "Verify the reference number format", text: "Ensure the CoS reference number is present and follows the correct alphanumeric pattern used by the Home Office." },
      { name: "Check the document timeline", text: "Verify that creation dates, modification dates, and validity periods are logically consistent and align with standard processing timelines." },
    ]),
    buildFaqSchema([
      {
        question: "How can I tell if my Certificate of Sponsorship is fake?",
        answer: "Look for five key warning signs: the sponsor not appearing on the official Home Office register, formatting inconsistencies compared to genuine documents, suspicious PDF metadata showing creation in consumer software, incorrect or missing reference numbers, and timeline inconsistencies in creation and modification dates.",
      },
      {
        question: "What should I do if I think my CoS is fraudulent?",
        answer: "Do not submit a visa application using a suspected fraudulent CoS. Report the matter to Action Fraud (the UK's national fraud reporting centre), consult a registered OISC immigration adviser, and consider using a verification tool like CheckByAI to analyse the document before taking further action.",
      },
      {
        question: "Can a fake CoS be used to apply for a UK visa?",
        answer: "Submitting a fraudulent Certificate of Sponsorship with a UK visa application is a serious offence. It can result in automatic visa refusal, a ban of up to 10 years from future UK immigration applications, and potential criminal prosecution under the Fraud Act 2006.",
      },
      {
        question: "How does CheckByAI detect fake CoS documents?",
        answer: "CheckByAI uses advanced AI-powered forensic analysis to examine PDF metadata, document structure, formatting patterns, reference number validity, and timeline consistency. The system compares your document against verified patterns from genuine CoS documents to identify signs of tampering or fabrication.",
      },
    ]),
  ]);
}

export function buildFakeCosRecoverySchema() {
  return buildPageSchema([
    buildArticleSchema(
      "Bought a Fake CoS? Here's What To Do Next | CheckByAI",
      "If you've paid for a fake Certificate of Sponsorship, act fast. Step-by-step guide: report to Action Fraud, contact an immigration solicitor, protect your visa status, and recover your money.",
      "/what-to-do-fake-cos",
    ),
    buildFaqSchema([
      {
        question: "What should I do if I bought a fake Certificate of Sponsorship?",
        answer: "Do not use the document. Report the fraud to Action Fraud on 0300 123 2040, contact an immigration solicitor immediately, gather all evidence of the transaction, and try to recover your money through your bank or credit card provider.",
      },
      {
        question: "Can I get my money back after buying a fake CoS?",
        answer: "You may be able to recover your money. Report the transaction to your bank for a potential chargeback. If you paid by credit card, Section 75 of the Consumer Credit Act may provide protection for amounts over £100. Act quickly for the best chance of recovery.",
      },
      {
        question: "Will a fake CoS affect my immigration status?",
        answer: "If you have not used the fake CoS in a visa application, your immigration status should not be affected. However, if you have already submitted it, contact an immigration solicitor immediately for advice on your specific situation.",
      },
      {
        question: "How do I report a fake Certificate of Sponsorship?",
        answer: "Report to Action Fraud by calling 0300 123 2040 or visiting actionfraud.police.uk. Provide all details including the seller's information, payment records, and copies of the fraudulent document.",
      },
      {
        question: "How can I verify a Certificate of Sponsorship is genuine?",
        answer: "Use CheckByAI's AI-powered verification tool to check any Certificate of Sponsorship for signs of fraud. You can also verify that the sponsoring employer is on the official Home Office register of licensed sponsors.",
      },
    ]),
  ]);
}
