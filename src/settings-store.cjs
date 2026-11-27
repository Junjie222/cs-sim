const { DatabaseSync } = require('node:sqlite');

// Keep individual preferences in the Windows user profile. SQLite serializes
// concurrent launches and commits the change before the renderer gets an acknowledgement.
class SettingsStore {
  constructor(filename) {
    this.database = new DatabaseSync(filename, { timeout: 2000 });
    this.database.exec('CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)');
    this.insert = this.database.prepare('INSERT OR IGNORE INTO settings VALUES (?, ?)');
    this.update = this.database.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value');
  }

  write(values, statement = this.update) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('Invalid settings.');
    const rows = Object.entries(values);
    if (rows.length > 256 || JSON.stringify(values).length > 128 * 1024) throw new Error('Invalid settings size.');
    this.database.exec('BEGIN IMMEDIATE');
    try {
      for (const [name, value] of rows) {
        if (!/^[a-z][a-zA-Z0-9]{0,63}$/.test(name) || Object.hasOwn(Object.prototype, name)) throw new Error('Invalid setting name.');
        statement.run(name, JSON.stringify(value));
      }
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  load(legacy) {
    this.write(legacy, this.insert);
    const rows = this.database.prepare('SELECT name, value FROM settings').all();
    return Object.fromEntries(rows.map(({ name, value }) => [name, JSON.parse(value)]));
  }
}

module.exports = { SettingsStore };
