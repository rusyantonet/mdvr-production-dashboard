'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const LEVELS = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_RE =
  /^(password|pass|pwd|token|usertoken|accesstoken|refreshtoken|authorization|cookie|set-cookie|sid|ms06_sid|secret|apikey|api_key)$/i;

function sanitizeValue(val, depth = 0, seen = new WeakSet()) {
  if (val === null || val === undefined) return val;
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') return val;
  if (val instanceof Error) {
    return {
      name: val.name,
      message: val.message,
      statusCode: val.statusCode,
      code: val.code,
    };
  }
  if (depth >= 4) return '[MaxDepth]';
  if (typeof val === 'object') {
    if (seen.has(val)) return '[Circular]';
    seen.add(val);
    if (Array.isArray(val)) {
      return val.slice(0, 50).map((item) => sanitizeValue(item, depth + 1, seen));
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeValue(v, depth + 1, seen);
      }
    }
    return out;
  }
  return String(val);
}

function createRequestId() {
  return `req_${crypto.randomBytes(6).toString('hex')}`;
}

class Logger {
  constructor({ level = 'info', format = 'pretty', logDir = '', baseMeta = {} } = {}) {
    this.level = LEVELS[level] !== undefined ? level : 'info';
    this.levelNum = LEVELS[this.level];
    this.format = format === 'json' ? 'json' : 'pretty';
    this.logDir = logDir || '';
    this.baseMeta = sanitizeValue(baseMeta) || {};
  }

  child(extraMeta = {}) {
    return new Logger({
      level: this.level,
      format: this.format,
      logDir: this.logDir,
      baseMeta: { ...this.baseMeta, ...(sanitizeValue(extraMeta) || {}) },
    });
  }

  _write(level, msg, meta) {
    if (LEVELS[level] < this.levelNum) return;

    const ts = new Date().toISOString();
    const safeMeta = meta && typeof meta === 'object' ? sanitizeValue(meta) : {};
    const record = {
      ts,
      level,
      msg: String(msg),
      ...this.baseMeta,
      ...safeMeta,
    };

    const jsonLine = JSON.stringify(record);

    if (this.format === 'json') {
      if (level === 'error') console.error(jsonLine);
      else if (level === 'warn') console.warn(jsonLine);
      else console.log(jsonLine);
    } else {
      const ctx = { ...this.baseMeta, ...safeMeta };
      const ctxKeys = Object.keys(ctx);
      const suffix = ctxKeys.length > 0 ? ` ${JSON.stringify(ctx)}` : '';
      const line = `[${ts.slice(11, 23)}] ${level.toUpperCase().padEnd(5)} ${record.msg}${suffix}`;
      if (level === 'error') console.error(line);
      else if (level === 'warn') console.warn(line);
      else console.log(line);
    }

    if (this.logDir) {
      const file = path.join(this.logDir, `app-${ts.slice(0, 10)}.log`);
      fs.appendFile(file, `${jsonLine}\n`, () => {});
    }
  }

  debug(msg, meta) {
    this._write('debug', msg, meta);
  }

  info(msg, meta) {
    this._write('info', msg, meta);
  }

  warn(msg, meta) {
    this._write('warn', msg, meta);
  }

  error(msg, meta) {
    this._write('error', msg, meta);
  }
}

module.exports = {
  Logger,
  createRequestId,
  sanitizeValue,
};
