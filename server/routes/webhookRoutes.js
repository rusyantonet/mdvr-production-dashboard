'use strict';

const { sendJson, readJsonBody } = require('../httpUtils');
const { validateWebhookUrl } = require('../webhookNotifier');

function createWebhookRoutes({ webhookNotifier, workflowDb, logger }) {
  return async function handleWebhookRoutes({ req, res, urlObj, pathname, session, scopedDb, bridge }) {
    if (!pathname.startsWith('/api/webhook')) return false;

    const userId = session.userId;
    const db = workflowDb || webhookNotifier?.workflowDb || bridge?.workflowDb || null;

    // GET /api/webhook/settings
    if (req.method === 'GET' && pathname === '/api/webhook/settings') {
      if (!webhookNotifier || !db) {
        sendJson(
          res,
          200,
          {
            data: {
              enabled: false,
              url: '',
              hasSecret: false,
              notifyCritical: true,
              notifyOverspeed: true,
              notifyFatigueEscalation: true,
              includeSnapshot: true,
              cooldownSec: 300,
              customHeaders: {},
              customHeaderCount: 0,
              updatedAt: null,
              serverEnabled: false,
              allowPrivateUrls: true,
            },
            stats: null,
          },
          { 'Cache-Control': 'no-store' },
          req
        );
        return true;
      }
      sendJson(
        res,
        200,
        {
          data: webhookNotifier.getPublicSettings(userId),
          stats: webhookNotifier.getStats(),
        },
        { 'Cache-Control': 'no-store' },
        req
      );
      return true;
    }

    // PUT /api/webhook/settings
    if (req.method === 'PUT' && pathname === '/api/webhook/settings') {
      if (!webhookNotifier || !db) {
        sendJson(res, 503, { error: 'Layanan Outbound Webhook belum diinisialisasi.' }, {}, req);
        return true;
      }
      const body = await readJsonBody(req, 64 * 1024);
      const nextUrl = body.url !== undefined ? String(body.url || '').trim() : undefined;
      const nextEnabled = body.enabled !== undefined ? Boolean(body.enabled) : undefined;

      // Validasi URL jika diaktifkan atau URL diisi
      if (nextUrl || nextEnabled === true) {
        const effectiveUrl =
          nextUrl !== undefined ? nextUrl : db.getWebhookSettings(userId).url;
        const check = validateWebhookUrl(effectiveUrl, {
          allowPrivateUrls: webhookNotifier.allowPrivateUrls,
        });
        if (!check.valid) {
          sendJson(res, 400, { error: check.error }, {}, req);
          return true;
        }
      }

      db.upsertWebhookSettings(userId, {
        enabled: nextEnabled,
        url: nextUrl,
        secret: typeof body.secret === 'string' ? body.secret : undefined,
        clearSecret: body.clearSecret === true,
        notifyCritical: body.notifyCritical !== undefined ? Boolean(body.notifyCritical) : undefined,
        notifyOverspeed: body.notifyOverspeed !== undefined ? Boolean(body.notifyOverspeed) : undefined,
        notifyFatigueEscalation:
          body.notifyFatigueEscalation !== undefined ? Boolean(body.notifyFatigueEscalation) : undefined,
        includeSnapshot: body.includeSnapshot !== undefined ? Boolean(body.includeSnapshot) : undefined,
        cooldownSec: body.cooldownSec !== undefined ? Number(body.cooldownSec) : undefined,
        customHeaders: body.customHeaders && typeof body.customHeaders === 'object' ? body.customHeaders : undefined,
      });

      const updated = webhookNotifier.getPublicSettings(userId);
      if (logger) {
        logger.info('Webhook settings updated', {
          requestId: req.requestId,
          userId,
          enabled: updated.enabled,
          hasSecret: updated.hasSecret,
          notifyCritical: updated.notifyCritical,
          notifyOverspeed: updated.notifyOverspeed,
          notifyFatigueEscalation: updated.notifyFatigueEscalation,
          cooldownSec: updated.cooldownSec,
        });
      }

      sendJson(
        res,
        200,
        {
          data: updated,
          stats: webhookNotifier.getStats(),
        },
        { 'Cache-Control': 'no-store' },
        req
      );
      return true;
    }

    // POST /api/webhook/test
    if (req.method === 'POST' && pathname === '/api/webhook/test') {
      if (!webhookNotifier) {
        sendJson(res, 503, { error: 'Layanan Outbound Webhook belum diinisialisasi.' }, {}, req);
        return true;
      }
      const body = await readJsonBody(req, 64 * 1024);
      const result = await webhookNotifier.sendTestWebhook(userId, {
        url: body.url,
        secret: body.secret,
        clearSecret: body.clearSecret === true,
        customHeaders: body.customHeaders,
      });
      sendJson(
        res,
        result.ok ? 200 : 502,
        {
          data: result,
        },
        { 'Cache-Control': 'no-store' },
        req
      );
      return true;
    }

    // GET /api/webhook/logs
    if (req.method === 'GET' && pathname === '/api/webhook/logs') {
      const limit = Math.min(200, Math.max(1, Number(urlObj.searchParams.get('limit') || 50)));
      const logs = db ? db.listWebhookLogs(userId, limit) : [];
      sendJson(
        res,
        200,
        {
          count: logs.length,
          data: logs,
          stats: webhookNotifier ? webhookNotifier.getStats() : null,
        },
        { 'Cache-Control': 'no-store' },
        req
      );
      return true;
    }

    // DELETE /api/webhook/logs
    if (req.method === 'DELETE' && pathname === '/api/webhook/logs') {
      const deleted = db ? db.clearWebhookLogs(userId) : 0;
      sendJson(res, 200, { deleted }, { 'Cache-Control': 'no-store' }, req);
      return true;
    }

    return false;
  };
}

module.exports = { createWebhookRoutes };
