const axios = require('axios');
const crypto = require('crypto');
const { dbAll, getHouseholdDb } = require('../db');
const logger = require('../utils/logger');
const { assertSafeWebhookUrl } = require('../utils/ssrf');
const { addJob } = require('./queue');

/**
 * WEBHOOK DISPATCHER SERVICE
 * Item 238: External service triggers
 */

async function dispatchWebhook(householdId, eventName, payload) {
  const db = getHouseholdDb(householdId);

  try {
    const webhooks = await dbAll(
      db,
      'SELECT * FROM webhooks WHERE household_id = ? AND is_active = 1 AND deleted_at IS NULL',
      [householdId]
    );

    for (const hook of webhooks) {
      // Isolate each hook: a single malformed `events` row (invalid JSON, or a
      // non-array like {"a":1} whose .includes is not a function) must not abort
      // the loop and silently skip every healthy webhook after it.
      try {
        const subscribedEvents = JSON.parse(hook.events || '[]');
        if (
          Array.isArray(subscribedEvents) &&
          (subscribedEvents.includes(eventName) || subscribedEvents.includes('*'))
        ) {
          // Use BullMQ for actual delivery to handle retries and timeouts
          await addJob('WEBHOOK_DELIVERY', {
            url: hook.url,
            secret: hook.secret,
            eventName,
            payload,
            householdId,
          });
        }
      } catch (hookErr) {
        logger.warn(
          `[WEBHOOK-DISPATCH] Skipping malformed webhook ${hook.id} for HH:${householdId}: ${hookErr.message}`
        );
      }
    }
  } catch (err) {
    logger.error(`[WEBHOOK-DISPATCH] Failed for HH:${householdId}, Event:${eventName}:`, err);
  }
}

async function deliverWebhook(url, secret, eventName, payload) {
  // SECURITY: Re-check URL safety at delivery time so webhooks created before
  // validation existed — or whose DNS now resolves internally — are never
  // dispatched (SSRF). Throws before any request is made.
  await assertSafeWebhookUrl(url);

  const timestamp = Date.now();
  const body = JSON.stringify({
    event: eventName,
    timestamp,
    data: payload,
  });

  const headers = {
    'Content-Type': 'application/json',
    'X-Hearthstone-Event': eventName,
    'X-Hearthstone-Timestamp': timestamp,
  };

  if (secret) {
    headers['X-Hearthstone-Signature'] = crypto
      .createHmac('sha256', secret)
      .update(`${timestamp}.${body}`)
      .digest('hex');
  }

  try {
    await axios.post(url, body, { headers, timeout: 5000 });
    logger.info(`[WEBHOOK-DELIVERY] Success: ${eventName} -> ${url}`);
  } catch (err) {
    logger.error(`[WEBHOOK-DELIVERY] Failed: ${eventName} -> ${url} | ${err.message}`);
    throw err; // Re-throw for BullMQ retry
  }
}

module.exports = { dispatchWebhook, deliverWebhook };
