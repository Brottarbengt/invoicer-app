import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.join(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'invoicer.db');

// Singleton database instance
let dbInstance: DatabaseSync | null = null;

export function getDatabase(): DatabaseSync {
  if (!dbInstance) {
    dbInstance = new DatabaseSync(DB_PATH);
    dbInstance.exec('PRAGMA foreign_keys = ON');
    initSchema(dbInstance);
    seedInitialData(dbInstance);
  }
  return dbInstance;
}

function initSchema(db: DatabaseSync) {
  // Users table
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT,
      pin_hash TEXT NOT NULL,
      person_number TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // User Profiles (company / sender info)
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id TEXT PRIMARY KEY,
      name TEXT,
      company TEXT,
      address TEXT,
      zip_and_city TEXT,
      phone TEXT,
      email TEXT,
      website TEXT,
      org_number TEXT,
      vat_number TEXT,
      bankgiro TEXT,
      plusgiro TEXT,
      bank_account TEXT,
      iban TEXT,
      swift_bic TEXT,
      tax_status TEXT,
      logo_url TEXT,
      logo_width INTEGER,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  // Sessions table
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  // Customers table
  db.exec(`
    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      company TEXT,
      address TEXT,
      zip_and_city TEXT,
      customer_number TEXT,
      email TEXT,
      phone TEXT,
      org_or_person_number TEXT,
      property_designation TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  // Invoices table
  db.exec(`
    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      invoice_number TEXT NOT NULL,
      invoice_date TEXT,
      due_date TEXT,
      customer_number TEXT,
      recipient_name TEXT,
      project_title TEXT,
      total_to_pay REAL,
      data_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  // Enforce unique invoice/customer numbers per user
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_user_number
      ON invoices(user_id, invoice_number);
  `);
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_user_number
      ON customers(user_id, customer_number)
      WHERE customer_number IS NOT NULL AND customer_number != '';
  `);

  linkInvoicesToCustomers(db);
}

type CustomerMatch = { id: string; name: string };

/** Add invoices.customer_id and attach existing invoices to the matching customer row. */
export function linkInvoicesToCustomers(db: DatabaseSync) {
  const columns = db.prepare('PRAGMA table_info(invoices)').all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === 'customer_id')) {
    db.exec('ALTER TABLE invoices ADD COLUMN customer_id TEXT');
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_invoices_customer_id
      ON invoices(customer_id);
  `);

  const unlinked = db
    .prepare(
      `
      SELECT id, user_id, customer_number, recipient_name, data_json
      FROM invoices
      WHERE customer_id IS NULL OR customer_id = ''
    `
    )
    .all() as Array<{
    id: string;
    user_id: string;
    customer_number: string | null;
    recipient_name: string | null;
    data_json: string;
  }>;

  const findByNumber = db.prepare(
    'SELECT id, name FROM customers WHERE user_id = ? AND customer_number = ?'
  );
  const setLink = db.prepare('UPDATE invoices SET customer_id = ?, data_json = ? WHERE id = ?');

  for (const invoice of unlinked) {
    const customerId = matchCustomerId(
      findByNumber.all(invoice.user_id, invoice.customer_number || '') as CustomerMatch[],
      invoice.recipient_name || ''
    );
    if (!customerId) continue;

    let dataJson = invoice.data_json;
    try {
      const parsed = JSON.parse(invoice.data_json);
      parsed.customerId = customerId;
      dataJson = JSON.stringify(parsed);
    } catch {
      dataJson = invoice.data_json;
    }
    setLink.run(customerId, dataJson, invoice.id);
  }
}

function matchCustomerId(matches: CustomerMatch[], recipientName: string): string | null {
  if (matches.length === 1) return matches[0].id;
  const named = matches.find((match) => match.name === recipientName);
  return named?.id || null;
}

export function hashPin(pin: string): string {
  return crypto.createHash('sha256').update(`kw_invoicer_salt_${pin}`).digest('hex');
}

function seedInitialData(db: DatabaseSync) {
  // Check if Karl user exists
  const existingUser = db.prepare('SELECT id FROM users WHERE id = ?').get('karl');
  if (!existingUser) {
    const now = new Date().toISOString();
    // Default PIN: 1234
    const defaultPinHash = hashPin('1234');

    db.prepare(`
      INSERT INTO users (id, name, email, pin_hash, person_number, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      'karl',
      'Karl Westergren',
      'Karlvestergren@gmail.com',
      defaultPinHash,
      '19841109-7515', // BankID ready
      now,
      now
    );

    // Initial sender profile for Karl
    db.prepare(`
      INSERT INTO user_profiles (
        user_id, name, company, address, zip_and_city, phone, email, website,
        org_number, vat_number, bankgiro, plusgiro, bank_account, iban, swift_bic,
        tax_status, logo_url, logo_width, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'karl',
      'Karl Westergren',
      "KW's BYGG",
      'Moravägen 6',
      '821 41 Bollnäs',
      '073-026 32 94',
      'Karlvestergren@gmail.com',
      '',
      '841109-7515',
      'SE841109751501',
      '5227-5153',
      '',
      '',
      '',
      '',
      'Godkänd för F-skatt',
      '/kws-bygg-logo.png',
      160,
      now
    );

    // Customers and invoices come from the live SQLite DB / import — no sample seed.
  }
}
