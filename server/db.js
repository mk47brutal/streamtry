const low = require('lowdb');
const FileSync = require('lowdb/adapters/FileSync');
const path = require('path');
const fs = require('fs');

let dbPath;
try {
  const electron = require('electron');
  if (typeof electron === 'string' || !electron.app) throw new Error('not in electron');
  dbPath = path.join(electron.app.getPath('userData'), 'data.json');
} catch (e) {
  dbPath = path.join(__dirname, '..', 'data.json');
}

fs.mkdirSync(path.dirname(dbPath), { recursive: true });
if (!fs.existsSync(dbPath)) {
  fs.writeFileSync(dbPath, JSON.stringify({ users: {}, activeUser: null }, null, 2));
}

const adapter = new FileSync(dbPath);
const db = low(adapter);

module.exports = db;
