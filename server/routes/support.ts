import type { Express } from "express";
import { isAuthenticated } from "../auth";
import { requireRole } from "../middleware/roleGuard";
import { storage } from "../storage";
import { logger } from "../utils/logger";
import { sendEmailReliably } from "../utils/resilientEmail";
import { escapeHtml } from "../utils/sponsorSeoHtml";
import { getAppUrl } from "../utils/appUrl";

export function registerSupportRoutes(app: Express): void {
  // User: submit a support ticket
  app.post("/api/support/tickets", isAuthenticated, async (req: any, res) => {
    try {
      const { subject, message } = req.body;
      if (!subject?.trim() || !message?.trim()) {
        return res.status(400).json({ message: "Subject and message are required" });
      }
      const ticket = await storage.createSupportTicket(req.user.id, {
        subject: subject.trim(),
        message: message.trim(),
      });
      res.json(ticket);
    } catch (err) {
      logger.error({ err }, "Error creating support ticket:");
      res.status(500).json({ message: "Failed to submit support request" });
    }
  });

  // User: get own tickets
  app.get("/api/support/tickets", isAuthenticated, async (req: any, res) => {
    try {
      const tickets = await storage.getUserSupportTickets(req.user.id);
      res.json(tickets);
    } catch (err) {
      logger.error({ err }, "Error fetching support tickets:");
      res.status(500).json({ message: "Failed to fetch support tickets" });
    }
  });

  // Admin: get all tickets
  app.get("/api/admin/support/tickets", requireRole("admin"), async (_req, res) => {
    try {
      const tickets = await storage.getAllSupportTicketsWithEmail();
      res.json(tickets);
    } catch (err) {
      logger.error({ err }, "Error fetching all support tickets:");
      res.status(500).json({ message: "Failed to fetch tickets" });
    }
  });

  // Admin: reply to a ticket (marks as resolved) and email the customer
  app.patch("/api/admin/support/tickets/:id/reply", requireRole("admin"), async (req: any, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id < 1) {
        return res.status(400).json({ message: "Invalid ticket id" });
      }
      const reply = typeof req.body?.reply === "string" ? req.body.reply.trim() : "";
      if (!reply) {
        return res.status(400).json({ message: "Reply text is required" });
      }
      if (reply.length > 5000) {
        return res.status(400).json({ message: "Reply must be 5000 characters or fewer" });
      }
      const ticket = await storage.replySupportTicket(id, reply);
      if (!ticket) {
        return res.status(404).json({ message: "Ticket not found" });
      }

      // Best effort: the reply is already saved and visible in the customer's dashboard.
      const customer = await storage.getUser(ticket.userId).catch(() => undefined);
      let emailed = false;
      if (customer?.email) {
        emailed = await sendEmailReliably({
          from: "CheckByAI <noreply@checkbyai.net>",
          to: [customer.email],
          subject: `Re: ${ticket.subject}`.slice(0, 200),
          html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
            <p style="color:#333;font-size:15px;margin-top:0;">We have replied to your support request <strong>${escapeHtml(ticket.subject)}</strong>:</p>
            <div style="background:#f5f7fa;padding:16px;border-radius:8px;color:#333;font-size:15px;white-space:pre-wrap;">${escapeHtml(reply)}</div>
            <p style="color:#999;font-size:12px;margin-top:24px;"><a href="${getAppUrl()}/dashboard" style="color:#1d4ed8;">Open your dashboard</a> to see this reply. Questions? <a href="mailto:support@checkbyai.net" style="color:#1d4ed8;">support@checkbyai.net</a></p>
          </div>`,
        }, "[Support]").catch(() => false);
      }
      res.json({ ...ticket, emailed });
    } catch (err) {
      logger.error({ err }, "Error replying to support ticket:");
      res.status(500).json({ message: "Failed to send reply" });
    }
  });
}
