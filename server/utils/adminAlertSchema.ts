/**
 * Additive database setup for cross-instance admin alert cooldowns.
 * Called under the existing boot-DDL advisory lock.
 */
export async function ensureAdminAlertSchema(client: { query(sql: string): Promise<unknown> }): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS admin_alert_dedup (
      incident_key varchar(64) PRIMARY KEY,
      claim_token varchar(36) NOT NULL,
      claimed_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}
