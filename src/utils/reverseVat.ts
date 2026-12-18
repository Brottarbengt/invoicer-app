import { InvoiceData, InvoiceItem } from '@/types/invoice';

/** Official invoice wording required by ML 17 kap. 24 § 14. */
export const REVERSE_VAT_INVOICE_LABEL = 'Omvänd betalningsskyldighet';

export function isInvoiceItem(item: InvoiceItem): boolean {
  return !item.type || item.type === 'item';
}

/**
 * A line is reverse-charged when the invoice mode is on and the line
 * has not been opted out. Missing flags count as reverse-charged so
 * older invoices with only enableReverseVat still calculate correctly.
 */
export function isReverseVatLine(invoice: InvoiceData, item: InvoiceItem): boolean {
  if (!invoice.enableReverseVat || !isInvoiceItem(item)) return false;
  return item.isReverseVat !== false;
}

/**
 * Sync reverse-charge flags.
 * resetLines: when turning the mode on, mark every item row as reverse-charged.
 * Otherwise keep explicit per-line choices and default missing flags to reverse-charged.
 */
export function applyReverseVatFlagsToItems(
  items: InvoiceItem[],
  enableReverseVat: boolean,
  resetLines: boolean = false
): InvoiceItem[] {
  return items.map((item) => {
    if (!isInvoiceItem(item)) {
      return { ...item, isReverseVat: false, isRotRut: enableReverseVat ? false : item.isRotRut };
    }
    if (!enableReverseVat) {
      return { ...item, isReverseVat: false };
    }
    return {
      ...item,
      isRotRut: false,
      isReverseVat: resetLines ? true : item.isReverseVat !== false,
    };
  });
}

export function clearRotFlags(items: InvoiceItem[]): InvoiceItem[] {
  return items.map((item) => ({ ...item, isRotRut: false }));
}

/** Swedish VAT number: SE + 10-digit org.nr + 01. */
export function formatBuyerVatNumber(orgOrPersonNumber?: string): string {
  const raw = (orgOrPersonNumber || '').trim();
  if (!raw) return '';

  const upper = raw.toUpperCase().replace(/\s+/g, '');
  const digits = raw.replace(/\D/g, '');

  if (upper.startsWith('SE') && digits.length >= 12) {
    return `SE${digits.slice(0, 12)}`;
  }

  if (digits.length === 12 && digits.startsWith('16')) {
    return `SE${digits.slice(2)}01`;
  }

  if (digits.length === 10 && Number(digits[2]) >= 2) {
    return `SE${digits}01`;
  }

  return raw;
}

export function buyerVatNumberLabel(invoice: InvoiceData): string {
  return invoice.enableReverseVat ? 'Momsnr:' : 'Personnr:';
}
