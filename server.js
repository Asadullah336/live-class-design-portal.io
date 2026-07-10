const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;
const host = process.env.HOST || '0.0.0.0';
const DB_FILE = path.join(__dirname, 'inventory.db');
const BACKUP_DIR = path.join(__dirname, 'backups');
const LAST_BACKUP_FILE = path.join(BACKUP_DIR, '.last-backup.json');
const ENABLE_SESSION_SYNC = false;
let db = null;

function serializeValue(value) {
  if (typeof value === 'undefined') {
    return null;
  }
  return JSON.stringify(value);
}

function parseValue(value) {
  if (typeof value !== 'string') {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch (error) {
    return value;
  }
}

function runDb(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) {
        reject(err);
        return;
      }
      resolve(this);
    });
  });
}

function allDb(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(rows || []);
    });
  });
}

function getDb(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(row || null);
    });
  });
}

function ensureBackupDirectory() {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
}

function readLastBackupInfo() {
  if (!fs.existsSync(LAST_BACKUP_FILE)) {
    return null;
  }

  try {
    return JSON.parse(fs.readFileSync(LAST_BACKUP_FILE, 'utf8'));
  } catch (error) {
    return null;
  }
}

function writeLastBackupInfo(timestamp) {
  ensureBackupDirectory();
  fs.writeFileSync(LAST_BACKUP_FILE, JSON.stringify({ lastBackupAt: timestamp }, null, 2));
}

async function createDailyBackup() {
  ensureBackupDirectory();
  const data = await getAllData();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(BACKUP_DIR, `daily-backup-${timestamp}.bak`);
  const payload = {
    meta: {
      createdAt: new Date().toISOString(),
      fileType: 'mybook-erp-backup',
      source: 'sqlite-server',
      version: '1.0'
    },
    storage: data
  };

  fs.writeFileSync(backupPath, JSON.stringify(payload, null, 2));
  writeLastBackupInfo(new Date().toISOString());
  return backupPath;
}

function scheduleNextBackup() {
  const lastBackup = readLastBackupInfo();
  const lastTime = lastBackup && lastBackup.lastBackupAt ? new Date(lastBackup.lastBackupAt).getTime() : 0;
  const now = Date.now();
  const elapsed = lastTime ? now - lastTime : Number.MAX_SAFE_INTEGER;
  const delay = lastTime && elapsed < 24 * 60 * 60 * 1000
    ? 24 * 60 * 60 * 1000 - elapsed
    : 0;

  setTimeout(() => {
    createDailyBackup()
      .catch((error) => {
        console.error('Scheduled daily backup failed:', error);
      })
      .finally(() => {
        scheduleNextBackup();
      });
  }, Math.max(0, delay));
}

function startDailyBackupScheduler() {
  ensureBackupDirectory();
  const lastBackup = readLastBackupInfo();
  const lastTime = lastBackup && lastBackup.lastBackupAt ? new Date(lastBackup.lastBackupAt).getTime() : 0;
  const elapsed = lastTime ? Date.now() - lastTime : Number.MAX_SAFE_INTEGER;

  if (!lastTime || elapsed >= 24 * 60 * 60 * 1000) {
    createDailyBackup()
      .catch((error) => {
        console.error('Initial daily backup failed:', error);
      })
      .finally(() => {
        scheduleNextBackup();
      });
  } else {
    scheduleNextBackup();
  }
}

async function initializeDatabase() {
  await new Promise((resolve, reject) => {
    db = new sqlite3.Database(DB_FILE, (err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });

  await runDb(`
    CREATE TABLE IF NOT EXISTS kv_store (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);
}

async function clearAllData() {
  await runDb('DELETE FROM kv_store');
}

async function getAllData() {
  const rows = await allDb('SELECT key, value FROM kv_store ORDER BY key');
  const data = {};

  rows.forEach((row) => {
    data[row.key] = parseValue(row.value);
  });

  return data;
}

async function setData(key, value) {
  if (value === null) {
    await runDb('DELETE FROM kv_store WHERE key = ?', [key]);
    return;
  }

  await runDb(
    'INSERT INTO kv_store(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, serializeValue(value)]
  );
}

async function getData(key) {
  const row = await getDb('SELECT value FROM kv_store WHERE key = ?', [key]);
  return row ? parseValue(row.value) : null;
}

app.use(express.json({ limit: '10mb' }));
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});
app.use(express.static(__dirname));

app.get('/health', async (req, res) => {
  try {
    await getDb('SELECT 1 as ok');
    res.json({ status: 'ok', database: DB_FILE });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

app.post('/save-data', async (req, res) => {
  try {
    if (req.body && typeof req.body === 'object') {
      if (Object.prototype.hasOwnProperty.call(req.body, 'key') && Object.prototype.hasOwnProperty.call(req.body, 'data')) {
        await setData(req.body.key, req.body.data === null ? null : req.body.data);
      } else if (Object.prototype.hasOwnProperty.call(req.body, 'storage') && typeof req.body.storage === 'object') {
        for (const [key, value] of Object.entries(req.body.storage)) {
          if (key === 'meta' || key === 'files') continue;
          await setData(key, value);
        }
      } else if (!Object.prototype.hasOwnProperty.call(req.body, 'key')) {
        for (const [key, value] of Object.entries(req.body)) {
          await setData(key, value);
        }
      }
    }

    const allData = await getAllData();
    res.json({ success: true, storedKeys: Object.keys(allData) });
  } catch (error) {
    console.error('save-data failed:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.post('/import-backup', async (req, res) => {
  try {
    const backup = req.body && typeof req.body === 'object' ? req.body : null;
    const source = backup && typeof backup.storage === 'object' ? backup.storage : backup;

    if (!source || typeof source !== 'object' || Array.isArray(source)) {
      return res.status(400).json({ success: false, message: 'Invalid backup payload' });
    }

    function isObject(v) {
      return v && typeof v === 'object' && !Array.isArray(v);
    }

    function getItemKey(item) {
      if (!item || typeof item !== 'object') return JSON.stringify(item);
      if (item.id) return String(item.id);
      if (item.invoiceNo) return String(item.invoiceNo);
      if (item.voucherNo) return String(item.voucherNo);
      if (item.productName) return String(item.productName).toLowerCase();
      if (item.customerName) return String(item.customerName).toLowerCase();
      if (item.supplierName || item.supplier) return String(item.supplierName || item.supplier).toLowerCase();
      if (item.name) return String(item.name).toLowerCase();
      return JSON.stringify(item);
    }

    function mergeArrays(existingArr, incomingArr) {
      const existing = Array.isArray(existingArr) ? existingArr.slice() : [];
      const keys = new Set(existing.map(i => getItemKey(i)));
      const added = [];
      for (const item of (Array.isArray(incomingArr) ? incomingArr : [])) {
        const k = getItemKey(item);
        if (!keys.has(k)) {
          existing.push(item);
          keys.add(k);
          added.push(item);
        }
      }
      return { merged: existing, added };
    }

    function mergeValues(existingVal, incomingVal) {
      if (typeof existingVal === 'undefined' || existingVal === null) {
        return { merged: incomingVal, addedCount: Array.isArray(incomingVal) ? incomingVal.length : 1 };
      }

      if (Array.isArray(existingVal) && Array.isArray(incomingVal)) {
        const { merged, added } = mergeArrays(existingVal, incomingVal);
        return { merged, addedCount: added.length };
      }

      if (isObject(existingVal) && isObject(incomingVal)) {
        const result = { ...existingVal };
        let addedCount = 0;
        for (const [k, v] of Object.entries(incomingVal)) {
          if (!Object.prototype.hasOwnProperty.call(result, k)) {
            result[k] = v;
            addedCount++;
            continue;
          }
          if (Array.isArray(result[k]) && Array.isArray(v)) {
            const m = mergeArrays(result[k], v);
            result[k] = m.merged;
            addedCount += m.added.length;
            continue;
          }
          if (isObject(result[k]) && isObject(v)) {
            const m = mergeValues(result[k], v);
            result[k] = m.merged;
            addedCount += m.addedCount || 0;
            continue;
          }
        }
        return { merged: result, addedCount };
      }

      return { merged: existingVal, addedCount: 0 };
    }

    const importedKeys = [];
    const addedSummary = {};

    for (const [key, value] of Object.entries(source)) {
      if (key === 'meta' || key === 'files') continue;
      try {
        const existing = await getData(key);
        const { merged, addedCount } = mergeValues(existing, value);
        await setData(key, merged);
        if (addedCount && addedCount > 0) {
          importedKeys.push(key);
          addedSummary[key] = addedCount;
        }
      } catch (err) {
        console.warn('Failed to merge key', key, err && err.message);
      }
    }

    const allData = await getAllData();
    writeLastBackupInfo(new Date().toISOString());

    res.json({ success: true, importedKeys, addedSummary, storedKeys: Object.keys(allData) });
  } catch (error) {
    console.error('import-backup failed:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.get('/load-data', async (req, res) => {
  try {
    res.json(await getAllData());
  } catch (error) {
    console.error('load-data failed:', error);
    res.status(500).json({ error: error.message });
  }
});

app.get('/users', async (req, res) => {
  try {
    const users = await getData('erp_users');
    res.json({ users: Array.isArray(users) ? users : [] });
  } catch (error) {
    console.error('users load failed:', error);
    res.status(500).json({ error: error.message });
  }
});

app.post('/users', async (req, res) => {
  try {
    const users = (await getData('erp_users')) || [];
    const nextUsers = Array.isArray(users) ? users : [];
    nextUsers.push(req.body);
    await setData('erp_users', nextUsers);
    res.json({ success: true });
  } catch (error) {
    console.error('users create failed:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.put('/users/:id', async (req, res) => {
  try {
    const users = (await getData('erp_users')) || [];
    const nextUsers = Array.isArray(users) ? users : [];
    const index = nextUsers.findIndex((u) => u.id === req.params.id);
    if (index !== -1) {
      nextUsers[index] = { ...nextUsers[index], ...req.body };
    }
    await setData('erp_users', nextUsers);
    res.json({ success: true });
  } catch (error) {
    console.error('users update failed:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.put('/users/:id/password', async (req, res) => {
  try {
    const users = (await getData('erp_users')) || [];
    const nextUsers = Array.isArray(users) ? users : [];
    const index = nextUsers.findIndex((u) => u.id === req.params.id);
    if (index !== -1) {
      nextUsers[index].password = req.body.password;
    }
    await setData('erp_users', nextUsers);
    res.json({ success: true });
  } catch (error) {
    console.error('users password update failed:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.delete('/users/:id', async (req, res) => {
  try {
    const users = (await getData('erp_users')) || [];
    const nextUsers = Array.isArray(users) ? users : [];
    await setData('erp_users', nextUsers.filter((u) => u.id !== req.params.id));
    res.json({ success: true });
  } catch (error) {
    console.error('users delete failed:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.post('/session/update', async (req, res) => {
  if (!ENABLE_SESSION_SYNC) {
    return res.json({ success: true, ignored: true, message: 'Cross-device session sync is disabled.' });
  }

  try {
    const { userId, userName, loginTime } = req.body;
    await setData('current_session', {
      userId,
      userName,
      loginTime: loginTime || new Date().toISOString(),
      lastUpdated: new Date().toISOString()
    });
    res.json({ success: true });
  } catch (error) {
    console.error('session update failed:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.get('/session/status', async (req, res) => {
  if (!ENABLE_SESSION_SYNC) {
    return res.json({ success: true, session: null, ignored: true, timestamp: new Date().toISOString() });
  }

  try {
    const session = await getData('current_session');
    res.json({
      success: true,
      session: session || null,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('session status check failed:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.post('/session/clear', async (req, res) => {
  if (!ENABLE_SESSION_SYNC) {
    return res.json({ success: true, ignored: true, message: 'Cross-device session sync is disabled.' });
  }

  try {
    await setData('current_session', null);
    res.json({ success: true });
  } catch (error) {
    console.error('session clear failed:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.post('/backup', async (req, res) => {
  try {
    const data = await getAllData();
    res.json({ status: 'ok', backup: data, createdAt: new Date().toISOString() });
  } catch (error) {
    console.error('backup failed:', error);
    res.status(500).json({ status: 'error', message: error.message });
  }
});

initializeDatabase()
  .then(() => {
    startDailyBackupScheduler();
    app.listen(port, host, () => {
      console.log(`Server running on http://${host}:${port}`);
      console.log(`SQLite database file: ${DB_FILE}`);
      console.log(`Backup directory: ${BACKUP_DIR}`);
    });
  })
  .catch((error) => {
    console.error('Failed to initialize SQLite database:', error);
    process.exit(1);
  });
