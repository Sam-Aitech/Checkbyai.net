import { pool } from "../db";
import { logger } from "../utils/logger";

const RETRYABLE_ERRORS = [
  "terminating connection due to administrator command",
  "connection terminated unexpectedly",
  "Connection terminated unexpectedly",
  "unable to connect",
  "ECONNRESET",
  "ECONNREFUSED",
  "socket hang up",
  "Client has encountered a connection error",
  "Connection refused",
  "timeout expired",
];

function isRetryableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return RETRYABLE_ERRORS.some(pattern => msg.includes(pattern));
}

async function warmConnection(): Promise<void> {
  try {
    const client = await pool.connect();
    await client.query("SELECT 1");
    client.release();
  } catch {
  }
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  label: string,
  maxRetries: number = 3,
  delayMs: number = 2000,
): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (err: unknown) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (isRetryableError(err)) {
        if (attempt < maxRetries) {
          const baseDelay = delayMs * Math.pow(2, attempt - 1);
          const jitter = baseDelay * 0.25 * (Math.random() * 2 - 1);
          const wait = baseDelay + jitter;
          logger.warn(`[DBRetry] ${label} failed (attempt ${attempt}/${maxRetries}): ${lastError.message}. Warming connection and retrying in ${wait}ms...`);
          await new Promise(resolve => setTimeout(resolve, wait));
          await warmConnection();
        } else {
          logger.error(`[DBRetry] ${label} failed on final attempt ${attempt}/${maxRetries}: ${lastError.message}`);
        }
      } else {
        throw err;
      }
    }
  }

  throw lastError || new Error(`${label} failed after ${maxRetries} retries`);
}
