import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { getDatabase } from '@/lib/db';
import { getNextInvoiceNumber, isInvoiceNumberTaken } from '@/lib/numbering';
import { InvoiceData, SavedCustomer } from '@/types/invoice';
import { calculateInvoice } from '@/utils/calculations';
import { copyInvoiceForCustomer } from '@/utils/invoiceCopy';

interface CustomerRow {
  id: string;
  name: string;
  company: string | null;
  address: string | null;
  zipAndCity: string | null;
  customerNumber: string | null;
  email: string | null;
  phone: string | null;
  orgOrPersonNumber: string | null;
  propertyDesignation: string | null;
}

function customerFromRow(row: CustomerRow): SavedCustomer {
  return {
    id: row.id,
    name: row.name,
    company: row.company || '',
    address: row.address || '',
    zipAndCity: row.zipAndCity || '',
    customerNumber: row.customerNumber || '',
    email: row.email || '',
    phone: row.phone || '',
    orgOrPersonNumber: row.orgOrPersonNumber || '',
    propertyDesignation: row.propertyDesignation || '',
  };
}

export async function POST(req: NextRequest) {
  const token = req.cookies.get('invoicer_session')?.value;
  const session = getSessionUser(token);

  if (!session) {
    return NextResponse.json({ success: false, error: 'Ej auktoriserad' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const invoiceId = typeof body?.invoiceId === 'string' ? body.invoiceId.trim() : '';
    const customerIds = Array.isArray(body?.customerIds)
      ? [
          ...new Set(
            body.customerIds
              .filter((id: unknown): id is string => typeof id === 'string' && Boolean(id.trim()))
              .map((id: string) => id.trim())
          ),
        ]
      : [];

    if (!invoiceId) {
      return NextResponse.json({ success: false, error: 'Faktura-ID saknas' }, { status: 400 });
    }
    if (customerIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Välj minst en kund som ska få en likadan faktura' },
        { status: 400 }
      );
    }

    const db = getDatabase();
    const sourceRow = db
      .prepare('SELECT id, customer_id, data_json FROM invoices WHERE id = ? AND user_id = ?')
      .get(invoiceId, session.userId) as
      | { id: string; customer_id: string | null; data_json: string }
      | undefined;

    if (!sourceRow) {
      return NextResponse.json(
        { success: false, error: 'Spara fakturan innan du skapar kopior till fler kunder' },
        { status: 404 }
      );
    }

    let source: InvoiceData;
    try {
      source = JSON.parse(sourceRow.data_json) as InvoiceData;
    } catch {
      return NextResponse.json({ success: false, error: 'Fakturan kunde inte läsas' }, { status: 500 });
    }

    const sourceCustomerId = sourceRow.customer_id || source.customerId || '';
    const created: Array<{ id: string; invoiceNumber: string; customerName: string; customerId: string }> =
      [];

    db.exec('BEGIN');
    try {
      for (const customerId of customerIds) {
        if (sourceCustomerId && customerId === sourceCustomerId) {
          continue;
        }

        const row = db
          .prepare(
            `
            SELECT id, name, company, address, zip_and_city as zipAndCity,
                   customer_number as customerNumber, email, phone,
                   org_or_person_number as orgOrPersonNumber,
                   property_designation as propertyDesignation
            FROM customers
            WHERE id = ? AND user_id = ?
          `
          )
          .get(customerId, session.userId) as CustomerRow | undefined;

        if (!row) {
          throw new Error('En vald kund finns inte i kundregistret');
        }

        const customer = customerFromRow(row);
        const invoiceNumber = getNextInvoiceNumber(db, session.userId, customer.customerNumber);
        if (isInvoiceNumberTaken(db, session.userId, invoiceNumber)) {
          throw new Error(`Fakturanummer ${invoiceNumber} används redan`);
        }

        const id = `faktura-kopia-${Date.now()}-${created.length + 1}`;
        const copy = copyInvoiceForCustomer(source, customer, invoiceNumber, id);
        const calc = calculateInvoice(copy);
        const now = new Date().toISOString();

        db.prepare(
          `
          INSERT INTO invoices (
            id, user_id, invoice_number, invoice_date, due_date,
            customer_number, customer_id, recipient_name, project_title, total_to_pay, data_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
        ).run(
          copy.id,
          session.userId,
          copy.invoiceNumber,
          copy.invoiceDate || '',
          copy.dueDate || '',
          copy.customerNumber || '',
          customer.id,
          copy.recipient?.name || '',
          copy.projectTitle || '',
          calc.totalToPay ?? null,
          JSON.stringify(copy),
          now,
          now
        );

        created.push({
          id: copy.id,
          invoiceNumber: copy.invoiceNumber,
          customerName: customer.name,
          customerId: customer.id,
        });
      }

      if (created.length === 0) {
        db.exec('ROLLBACK');
        return NextResponse.json(
          {
            success: false,
            error: 'Välj andra kunder än den som redan står på fakturan',
          },
          { status: 400 }
        );
      }

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return NextResponse.json({ success: true, invoices: created });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Kunde inte skapa fakturakopior';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
