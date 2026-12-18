import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { getDatabase } from '@/lib/db';
import { isInvoiceNumberTaken } from '@/lib/numbering';
import { InvoiceData } from '@/types/invoice';
import { calculateInvoice } from '@/utils/calculations';

export async function GET(req: NextRequest) {
  const token = req.cookies.get('invoicer_session')?.value;
  const session = getSessionUser(token);

  if (!session) {
    return NextResponse.json({ success: false, error: 'Ej auktoriserad' }, { status: 401 });
  }

  const db = getDatabase();
  const rows = db
    .prepare(
      `
    SELECT id, invoice_number, invoice_date, due_date, customer_number, customer_id,
           recipient_name, project_title, total_to_pay, data_json, created_at, updated_at
    FROM invoices
    WHERE user_id = ?
    ORDER BY created_at DESC
  `
    )
    .all(session.userId) as any[];

  const invoices = rows
    .map((r) => {
      try {
        const parsed = JSON.parse(r.data_json) as InvoiceData;
        if (r.customer_id) parsed.customerId = r.customer_id;
        return parsed;
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  return NextResponse.json({ success: true, invoices });
}

export async function POST(req: NextRequest) {
  try {
    const token = req.cookies.get('invoicer_session')?.value;
    const session = getSessionUser(token);

    if (!session) {
      return NextResponse.json({ success: false, error: 'Ej auktoriserad' }, { status: 401 });
    }

    const invoice: InvoiceData = await req.json();

    if (!invoice.id || !invoice.invoiceNumber?.trim()) {
      return NextResponse.json(
        { success: false, error: 'Faktura-ID och fakturanummer krävs' },
        { status: 400 }
      );
    }

    const invoiceNumber = invoice.invoiceNumber.trim();
    const db = getDatabase();

    if (isInvoiceNumberTaken(db, session.userId, invoiceNumber, invoice.id)) {
      return NextResponse.json(
        {
          success: false,
          error: `Fakturanummer ${invoiceNumber} används redan. Välj ett unikt nummer.`,
        },
        { status: 409 }
      );
    }

    const now = new Date().toISOString();
    const calc = calculateInvoice(invoice);
    const customerId = resolveOwnedCustomerId(db, session.userId, invoice);
    const storedInvoice = { ...invoice, invoiceNumber, customerId: customerId || undefined };
    const dataJson = JSON.stringify(storedInvoice);

    const existing = db
      .prepare(
        'SELECT id, invoice_number, recipient_name, customer_number, customer_id FROM invoices WHERE id = ? AND user_id = ?'
      )
      .get(invoice.id, session.userId) as
      | {
          id: string;
          invoice_number: string;
          recipient_name: string;
          customer_number: string;
          customer_id: string | null;
        }
      | undefined;

    if (existing) {
      const incomingCustomer = (
        invoice.customerNumber ||
        invoice.recipient?.customerNumber ||
        ''
      ).trim();
      const storedCustomer = (existing.customer_number || '').trim();
      const customerNumberChanged =
        Boolean(storedCustomer) &&
        Boolean(incomingCustomer) &&
        storedCustomer !== incomingCustomer;
      const customerIdChanged =
        Boolean(existing.customer_id) &&
        Boolean(customerId) &&
        existing.customer_id !== customerId;

      // Same saved invoice id must not be rewritten into another customer's invoice.
      if (customerIdChanged || customerNumberChanged) {
        return NextResponse.json(
          {
            success: false,
            error: `Faktura ${existing.invoice_number} är redan sparad för ${existing.recipient_name}. Skapa en ny faktura för den andra kunden.`,
          },
          { status: 409 }
        );
      }

      const linkedCustomerId = existing.customer_id || customerId || null;

      db.prepare(`
        UPDATE invoices SET
          invoice_number = ?,
          invoice_date = ?,
          due_date = ?,
          customer_number = ?,
          customer_id = ?,
          recipient_name = ?,
          project_title = ?,
          total_to_pay = ?,
          data_json = ?,
          updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(
        invoiceNumber,
        invoice.invoiceDate || '',
        invoice.dueDate || '',
        invoice.customerNumber || invoice.recipient?.customerNumber || '',
        linkedCustomerId,
        invoice.recipient?.name || '',
        invoice.projectTitle || '',
        calc.totalToPay ?? null,
        JSON.stringify({ ...storedInvoice, customerId: linkedCustomerId || undefined }),
        now,
        invoice.id,
        session.userId
      );
    } else {
      try {
        db.prepare(`
          INSERT INTO invoices (
            id, user_id, invoice_number, invoice_date, due_date,
            customer_number, customer_id, recipient_name, project_title, total_to_pay, data_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          invoice.id,
          session.userId,
          invoiceNumber,
          invoice.invoiceDate || '',
          invoice.dueDate || '',
          invoice.customerNumber || invoice.recipient?.customerNumber || '',
          customerId,
          invoice.recipient?.name || '',
          invoice.projectTitle || '',
          calc.totalToPay ?? null,
          dataJson,
          now,
          now
        );
      } catch (err: any) {
        if (String(err?.message || '').includes('UNIQUE')) {
          return NextResponse.json(
            {
              success: false,
              error: `Fakturanummer ${invoiceNumber} används redan. Välj ett unikt nummer.`,
            },
            { status: 409 }
          );
        }
        throw err;
      }
    }

    return NextResponse.json({ success: true, invoiceNumber });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

function resolveOwnedCustomerId(
  db: ReturnType<typeof getDatabase>,
  userId: string,
  invoice: InvoiceData
): string | null {
  if (invoice.customerId) {
    const owned = db
      .prepare('SELECT id FROM customers WHERE id = ? AND user_id = ?')
      .get(invoice.customerId, userId) as { id: string } | undefined;
    if (owned) return owned.id;
  }

  const customerNumber = (invoice.customerNumber || invoice.recipient?.customerNumber || '').trim();
  if (!customerNumber) return null;

  const matches = db
    .prepare('SELECT id, name FROM customers WHERE user_id = ? AND customer_number = ?')
    .all(userId, customerNumber) as Array<{ id: string; name: string }>;

  if (matches.length === 1) return matches[0].id;
  const named = matches.find((match) => match.name === invoice.recipient?.name);
  return named?.id || null;
}

export async function DELETE(req: NextRequest) {
  try {
    const token = req.cookies.get('invoicer_session')?.value;
    const session = getSessionUser(token);

    if (!session) {
      return NextResponse.json({ success: false, error: 'Ej auktoriserad' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ success: false, error: 'ID saknas' }, { status: 400 });
    }

    const db = getDatabase();
    db.prepare('DELETE FROM invoices WHERE id = ? AND user_id = ?').run(id, session.userId);

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
