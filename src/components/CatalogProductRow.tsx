import { useEffect, useState, type KeyboardEvent } from 'react';
import { AlertTriangle, Check, Pencil, QrCode, Trash2, X } from 'lucide-react';
import type { ProductItem } from '../types';
import type { InlineProductDraft } from '../utils/csvInventory';
import { formatIDR } from '../utils/posLogic';
import { ProductImage } from './ProductImage';

interface CatalogProductRowProps {
  item: ProductItem;
  storeRequiresShipping: boolean;
  lowStockThreshold: number;
  isEditing: boolean;
  rapidEditMode: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: (draft: InlineProductDraft) => { ok: true } | { ok: false; error: string };
  onDelete: () => void;
  onGenerateQr?: () => void;
}

export function CatalogProductRow({
  item,
  storeRequiresShipping,
  lowStockThreshold,
  isEditing,
  rapidEditMode,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onDelete,
  onGenerateQr,
}: CatalogProductRowProps) {
  const [nameDraft, setNameDraft] = useState(item.name);
  const [priceDraft, setPriceDraft] = useState(String(item.price));
  const [stockDraft, setStockDraft] = useState(String(item.stock));
  const [descDraft, setDescDraft] = useState(item.description);
  const [validationError, setValidationError] = useState('');

  // Reset form drafts whenever entering edit mode or underlying item changes
  useEffect(() => {
    setNameDraft(item.name);
    setPriceDraft(String(item.price));
    setStockDraft(String(item.stock));
    setDescDraft(item.description);
    setValidationError('');
  }, [isEditing, item.id, item.name, item.price, item.stock, item.description]);

  const handleSave = () => {
    const result = onSaveEdit({
      name: nameDraft,
      price: priceDraft,
      description: descDraft,
      stock: stockDraft,
    });
    if (!result.ok) {
      setValidationError(result.error);
      return;
    }
    setValidationError('');
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSave();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onCancelEdit();
    }
  };

  const showEditor = isEditing || rapidEditMode;
  const hasUnsavedChanges =
    nameDraft !== item.name ||
    priceDraft !== String(item.price) ||
    stockDraft !== String(item.stock) ||
    descDraft !== item.description;

  const parsedPreviewPrice = Number.parseInt(priceDraft.replace(/[^0-9]/g, ''), 10);

  if (showEditor) {
    return (
      <div
        className="p-4 bg-indigo-50/30 flex flex-col sm:flex-row items-start gap-4"
        data-testid={`product-row-editing-${item.id}`}
      >
        <ProductImage
          src={item.imageUrl}
          alt={item.name}
          className="w-24 h-20 rounded-lg object-cover shrink-0 border border-slate-200"
        />
        <div className="flex-1 min-w-0 w-full space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-6">
              <label
                htmlFor={`edit-name-${item.id}`}
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                Product Name
              </label>
              <input
                id={`edit-name-${item.id}`}
                type="text"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                aria-label={`Edit name for ${item.name}`}
                className="w-full px-2.5 py-1.5 text-sm font-medium bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="sm:col-span-4">
              <label
                htmlFor={`edit-price-${item.id}`}
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                Price (IDR)
                {Number.isFinite(parsedPreviewPrice) && parsedPreviewPrice > 0 && (
                  <span className="ml-1.5 font-mono text-indigo-600">
                    {formatIDR(parsedPreviewPrice)}
                  </span>
                )}
              </label>
              <input
                id={`edit-price-${item.id}`}
                type="number"
                min="1"
                value={priceDraft}
                onChange={(e) => setPriceDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                aria-label={`Edit price for ${item.name}`}
                className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor={`edit-stock-${item.id}`}
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                Stock
              </label>
              <input
                id={`edit-stock-${item.id}`}
                type="number"
                min="0"
                value={stockDraft}
                onChange={(e) => setStockDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                aria-label={`Edit stock for ${item.name}`}
                className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor={`edit-desc-${item.id}`}
              className="block text-[11px] font-medium text-slate-600 mb-1"
            >
              Product Description
            </label>
            <textarea
              id={`edit-desc-${item.id}`}
              rows={2}
              value={descDraft}
              onChange={(e) => setDescDraft(e.target.value)}
              aria-label={`Edit description for ${item.name}`}
              className="w-full px-2.5 py-1.5 text-xs leading-relaxed bg-white border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:border-indigo-500"
            />
          </div>

          {validationError && (
            <p role="alert" className="text-xs font-medium text-rose-700">
              {validationError}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-[11px] text-slate-500">
              {hasUnsavedChanges
                ? 'Unsaved edits — click Save or press Enter'
                : 'Up to date'}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {!rapidEditMode && (
                <button
                  type="button"
                  onClick={onCancelEdit}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  Cancel
                </button>
              )}
              {rapidEditMode && hasUnsavedChanges && (
                <button
                  type="button"
                  onClick={() => {
                    setNameDraft(item.name);
                    setPriceDraft(String(item.price));
                    setStockDraft(String(item.stock));
                    setDescDraft(item.description);
                    setValidationError('');
                  }}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-md cursor-pointer whitespace-nowrap"
                >
                  Reset
                </button>
              )}
              <button
                type="button"
                disabled={rapidEditMode && !hasUnsavedChanges}
                onClick={handleSave}
                aria-label={`Save changes for ${item.name}`}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 disabled:cursor-not-allowed rounded-md cursor-pointer whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                Save
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 flex items-start gap-4" data-testid={`product-row-${item.id}`}>
      <ProductImage
        src={item.imageUrl}
        alt={item.name}
        className="w-24 h-20 rounded-lg object-cover shrink-0 border border-slate-200"
      />
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">{item.name}</h3>
          <div className="flex items-center gap-1 shrink-0">
            {onGenerateQr && (
              <button
                type="button"
                onClick={onGenerateQr}
                aria-label={`Generate QR code for ${item.name}`}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:text-indigo-700 rounded-md hover:bg-indigo-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                QR
              </button>
            )}
            <button
              type="button"
              onClick={onStartEdit}
              aria-label={`Edit ${item.name}`}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:text-indigo-700 rounded-md hover:bg-indigo-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
              Edit
            </button>
            <button
              type="button"
              onClick={onDelete}
              aria-label={`Delete ${item.name}`}
              className="p-1.5 text-slate-400 hover:text-rose-600 rounded-md hover:bg-rose-50 transition-colors cursor-pointer shrink-0"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>
        <p className="text-xs text-slate-600 mt-1 leading-relaxed">{item.description}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="font-mono font-semibold text-slate-900 tabular-nums">
            {formatIDR(item.price)}
          </span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          {lowStockThreshold > 0 && item.stock < lowStockThreshold ? (
            <span
              className={`inline-flex items-center gap-1 font-mono font-semibold tabular-nums ${
                item.stock <= 0 ? 'text-rose-700' : 'text-amber-700'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {item.stock <= 0
                ? `Out of Stock (min ${lowStockThreshold})`
                : `Low Stock: ${item.stock} left (min ${lowStockThreshold})`}
            </span>
          ) : (
            <span className="text-slate-500 font-mono tabular-nums">
              Stock {item.stock}
            </span>
          )}
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span className="text-slate-500">
            {item.isDigitalOnly || !storeRequiresShipping
              ? 'Digital / No Shipping'
              : 'Physical Shipment'}
          </span>
        </div>
      </div>
    </div>
  );
}
