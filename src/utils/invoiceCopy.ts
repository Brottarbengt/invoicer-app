import { InvoiceData, RecipientInfo, SavedCustomer } from '@/types/invoice';

export function recipientFromSavedCustomer(customer: SavedCustomer): RecipientInfo {
  return {
    name: customer.name,
    company: customer.company || '',
    address: customer.address || '',
    zipAndCity: customer.zipAndCity || '',
    customerNumber: customer.customerNumber || '',
    email: customer.email || '',
    phone: customer.phone || '',
    orgOrPersonNumber: customer.orgOrPersonNumber || '',
    propertyDesignation: customer.propertyDesignation || '',
    housingType: customer.housingType,
    apartmentNumber: customer.apartmentNumber,
    brfOrgNumber: customer.brfOrgNumber,
  };
}

/** Same commercial content, but this customer's details and their invoice number. */
export function copyInvoiceForCustomer(
  source: InvoiceData,
  customer: SavedCustomer,
  invoiceNumber: string,
  id: string
): InvoiceData {
  const recipient = recipientFromSavedCustomer(customer);

  return {
    ...source,
    id,
    invoiceNumber,
    customerId: customer.id,
    customerNumber: recipient.customerNumber,
    yourReference: customer.name.split(' ')[0] || '',
    orderNumber: '',
    recipient,
    items: source.items.map((item, index) => ({
      ...item,
      id: `${id}-rad-${index + 1}`,
    })),
  };
}
