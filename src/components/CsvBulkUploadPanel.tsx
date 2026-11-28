import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import type { StoreBot } from '../types';
import {
  generateSampleInventoryCsv,
  mergeCsvProductsIntoCategories,
  parseInventoryCsv,
  type CsvImportMode,
} from '../utils/csvInventory';
import { formatIDR } from '../utils/posLogic';

interface CsvBulkUploadPanelProps {
  activeStore: StoreBot;
  onImportComplete: (
    updatedStore: StoreBot,
    summaryMessage: string
  ) => void;
  onClose: () => void;
}

export function CsvBulkUploadPanel({
  activeStore,
  onImportComplete,
  onClose,
}: CsvBulkUploadPanelProps) {
  const [csvText, setCsvText] = useState('');
  const [selectedFileName, setSelectedFileName] = useState('');
  const [importMode, setImportMode] = useState<CsvImportMode>('upsert');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const preview = useMemo(() => {
    if (!csvText.trim()) return null;
    return parseInventoryCsv(csvText, activeStore.requiresShipping);
  }, [csvText, activeStore.requiresShipping]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result ?? ''));
    };
    reader.readAsText(file);
  };

  const handleDownloadTemplate = () => {
    const content = generateSampleInventoryCsv(activeStore);
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${activeStore.id}_inventory_template.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  const handleLoadSampleCsv = () => {
    setSelectedFileName(`${activeStore.id}_starter_catalog.csv`);
    setCsvText(generateSampleInventoryCsv(activeStore));
  };

  const handleCommitImport = () => {
    if (!preview || preview.validRows.length === 0) return;

    const merged = mergeCsvProductsIntoCategories(
      activeStore.categories,
      preview.validRows,
      importMode
    );

    const parts: string[] = [];
    if (merged.addedCount > 0) parts.push(`${merged.addedCount} added`);
    if (merged.updatedCount > 0) parts.push(`${merged.updatedCount} updated`);
    if (merged.newCategoriesCount > 0) {
      parts.push(
        `${merged.newCategoriesCount} new ${
          merged.newCategoriesCount === 1 ? 'category' : 'categories'
        } created`
      );
    }

    onImportComplete(
      { ...activeStore, categories: merged.categories },
      `CSV import complete for ${activeStore.storeName}: ${parts.join(', ')}.`
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="csv-import-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 sm:p-6 overflow-y-auto"
    >
      <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-xl overflow-hidden my-auto">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div>
            <h2
              id="csv-import-dialog-title"
              className="text-base font-semibold text-slate-900 flex items-center gap-2"
            >
              <FileSpreadsheet className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
              Bulk Upload Product Inventory (CSV)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Onboard or update <span className="font-medium text-slate-700">{activeStore.storeName}</span> using a spreadsheet CSV with columns{' '}
              <span className="font-mono text-slate-700">
                category, name, price, description, stock
              </span>
              .
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close CSV bulk upload dialog"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          {/* Upload Controls & Template Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer transition-colors whitespace-nowrap shrink-0">
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Choose CSV File</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  aria-label="Upload product inventory CSV file"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>

              <button
                type="button"
                onClick={handleLoadSampleCsv}
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Load Starter Sample
              </button>

              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Download Template
              </button>
            </div>

            {selectedFileName && (
              <span className="text-xs font-mono text-slate-600 truncate max-w-[220px]">
                {selectedFileName}
              </span>
            )}
          </div>

          {/* CSV Raw Paste / Quick Edit Area */}
          <div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="csv-raw-textarea"
                className="text-xs font-medium text-slate-700"
              >
                CSV Data (upload a file above or paste rows directly)
              </label>
              <div
                role="group"
                aria-label="Duplicate product handling"
                className="inline-flex items-center gap-1 p-0.5 bg-slate-100 border border-slate-200 rounded-md self-start"
              >
                <button
                  type="button"
                  onClick={() => setImportMode('upsert')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-xs transition-colors whitespace-nowrap cursor-pointer ${
                    importMode === 'upsert'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Update Matching Names
                </button>
                <button
                  type="button"
                  onClick={() => setImportMode('append')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-xs transition-colors whitespace-nowrap cursor-pointer ${
                    importMode === 'append'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Add All as New
                </button>
              </div>
            </div>
            <textarea
              id="csv-raw-textarea"
              rows={5}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder={`category,name,price,description,stock\nSmartphones,"Galaxy A56 5G",5999000,"256GB AMOLED display, official warranty",15`}
              className="w-full px-3 py-2.5 text-xs font-mono leading-relaxed border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
            />
          </div>

          {/* Live Validation & Preview Table */}
          {preview && (
            <div className="space-y-3" data-testid="csv-import-preview">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="font-mono tabular-nums">{preview.validRows.length}</span> ready to import
                  </span>
                  {preview.errors.length > 0 && (
                    <>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="inline-flex items-center gap-1.5 font-medium text-rose-700">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span className="font-mono tabular-nums">{preview.errors.length}</span> skipped with errors
                      </span>
                    </>
                  )}
                </div>
                <span className="text-slate-500 font-mono tabular-nums">
                  {preview.totalDataRows} data rows scanned
                </span>
              </div>

              {preview.errors.length > 0 && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg space-y-1">
                  <p className="text-xs font-semibold text-rose-900">
                    Rows needing attention (will be skipped unless corrected above):
                  </p>
                  <ul className="space-y-1 text-xs text-rose-800">
                    {preview.errors.slice(0, 5).map((err) => (
                      <li key={`${err.rowNumber}-${err.reason}`} className="font-mono">
                        Line {err.rowNumber}: {err.reason}
                      </li>
                    ))}
                    {preview.errors.length > 5 && (
                      <li className="text-rose-700">
                        + {preview.errors.length - 5} more validation errors
                      </li>
                    )}
                  </ul>
                </div>
              )}

              {preview.validRows.length > 0 && (
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="overflow-x-auto max-h-56">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                        <tr>
                          <th className="py-2.5 px-3 font-semibold">Category</th>
                          <th className="py-2.5 px-3 font-semibold">Product Name</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Price (IDR)</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Stock</th>
                          <th className="py-2.5 px-3 font-semibold">Description</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 bg-white">
                        {preview.validRows.map((row) => (
                          <tr key={`${row.rowNumber}-${row.name}`}>
                            <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                              {row.categoryName}
                            </td>
                            <td className="py-2 px-3 font-medium text-slate-900 whitespace-nowrap">
                              {row.name}
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-900 whitespace-nowrap">
                              {formatIDR(row.price)}
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-600 whitespace-nowrap">
                              {row.stock}
                            </td>
                            <td className="py-2 px-3 text-slate-600 max-w-xs truncate">
                              {row.description}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500">
            Imported items sync immediately to {activeStore.discordConfig.botHandle}.
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!preview || preview.validRows.length === 0}
              onClick={handleCommitImport}
              className="px-4 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 disabled:cursor-not-allowed rounded-lg cursor-pointer whitespace-nowrap"
            >
              Import {preview?.validRows.length ?? 0}{' '}
              {preview?.validRows.length === 1 ? 'Product' : 'Products'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
