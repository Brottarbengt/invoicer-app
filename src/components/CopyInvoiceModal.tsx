'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { SavedCustomer } from '@/types/invoice';
import { Copy, Search, X } from 'lucide-react';

export interface CreatedInvoiceCopy {
  id: string;
  invoiceNumber: string;
  customerName: string;
  customerId: string;
}

interface CopyInvoiceModalProps {
  isOpen: boolean;
  onClose: () => void;
  customers: SavedCustomer[];
  currentCustomerId?: string;
  currentCustomerNumber?: string;
  invoiceNumber: string;
  recipientName: string;
  isCreating: boolean;
  created: CreatedInvoiceCopy[];
  onCreate: (customerIds: string[]) => void;
  onOpenInvoice: (invoiceId: string) => void;
}

export const CopyInvoiceModal: React.FC<CopyInvoiceModalProps> = ({
  isOpen,
  onClose,
  customers,
  currentCustomerId,
  currentCustomerNumber,
  invoiceNumber,
  recipientName,
  isCreating,
  created,
  onCreate,
  onOpenInvoice,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [nextNumbers, setNextNumbers] = useState<Record<string, string>>({});

  const otherCustomers = useMemo(() => {
    const currentNumber = (currentCustomerNumber || '').trim();
    return customers.filter((customer) => {
      if (currentCustomerId && customer.id === currentCustomerId) return false;
      if (currentNumber && (customer.customerNumber || '').trim() === currentNumber) return false;
      return true;
    });
  }, [customers, currentCustomerId, currentCustomerNumber]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return otherCustomers;
    return otherCustomers.filter((customer) => {
      const haystack = [
        customer.name,
        customer.company,
        customer.customerNumber,
        customer.address,
        customer.zipAndCity,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [otherCustomers, searchQuery]);

  useEffect(() => {
    if (!isOpen) {
      setSearchQuery('');
      setSelectedIds([]);
      setNextNumbers({});
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || selectedIds.length === 0) return;

    let cancelled = false;
    const missing = selectedIds.filter((id) => !nextNumbers[id]);
    if (missing.length === 0) return;

    (async () => {
      const updates: Record<string, string> = {};
      for (const id of missing) {
        const customer = customers.find((item) => item.id === id);
        const customerNumber = customer?.customerNumber || '';
        try {
          const params = new URLSearchParams({ type: 'invoice' });
          if (customerNumber) params.set('customerNumber', customerNumber);
          const res = await fetch(`/api/numbers/next?${params.toString()}`);
          const data = await res.json();
          if (data.success && data.number) updates[id] = String(data.number);
        } catch {
          // The server assigns the final number when the copies are created.
        }
      }
      if (!cancelled && Object.keys(updates).length > 0) {
        setNextNumbers((prev) => ({ ...prev, ...updates }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedIds, customers, nextNumbers]);

  if (!isOpen) return null;

  const toggleCustomer = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 no-print">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2">
            <Copy className="w-5 h-5 text-red-600" />
            <h2 className="font-bold text-slate-800 text-sm">Samma faktura till fler kunder</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-3 flex-1">
          {created.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs text-slate-600">
                Faktura #{invoiceNumber} för {recipientName || 'kunden'} ligger kvar. De nya fakturorna har
                samma rader och belopp, men egna kunduppgifter och fakturanummer.
              </p>
              {created.map((invoice) => (
                <div
                  key={invoice.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50"
                >
                  <div>
                    <div className="text-sm font-bold text-slate-900">#{invoice.invoiceNumber}</div>
                    <div className="text-xs text-slate-600">{invoice.customerName}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenInvoice(invoice.id)}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800"
                  >
                    Öppna
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <>
              <p className="text-xs text-slate-600 leading-relaxed">
                Faktura #{invoiceNumber || '—'} för {recipientName || 'vald kund'} sparas som den är. Varje
                vald kund får en egen faktura med samma rader, sina kunduppgifter och nästa fakturanummer i
                sin serie.
              </p>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Sök kund"
                  className="w-full pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500/30"
                />
              </div>

              <div className="space-y-1.5">
                {filteredCustomers.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-8">Inga andra kunder att välja.</p>
                ) : (
                  filteredCustomers.map((customer) => {
                    const checked = selectedIds.includes(customer.id);
                    return (
                      <label
                        key={customer.id}
                        className={`flex items-center gap-3 p-2.5 rounded-xl border cursor-pointer ${
                          checked
                            ? 'border-red-300 bg-red-50'
                            : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCustomer(customer.id)}
                          className="w-4 h-4 accent-red-600"
                        />
                        <span className="flex-1 min-w-0">
                          <span className="block text-xs font-semibold text-slate-800 truncate">
                            {customer.name}
                            {customer.company && customer.company !== customer.name
                              ? ` · ${customer.company}`
                              : ''}
                          </span>
                          <span className="block text-[11px] text-slate-500">
                            Kundnr {customer.customerNumber || 'saknas'}
                            {checked && nextNumbers[customer.id]
                              ? ` · faktura #${nextNumbers[customer.id]}`
                              : ''}
                          </span>
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>

        <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-200"
          >
            {created.length > 0 ? 'Stäng' : 'Avbryt'}
          </button>
          {created.length === 0 && (
            <button
              type="button"
              disabled={selectedIds.length === 0 || isCreating}
              onClick={() => onCreate(selectedIds)}
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
            >
              {isCreating
                ? 'Skapar fakturor...'
                : `Skapa ${selectedIds.length || ''} ${selectedIds.length === 1 ? 'faktura' : 'fakturor'}`.trim()}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
