import { jsPDF } from 'jspdf';
import {
  buildAnalyticsCsvReport,
  buildReportFileSlug,
  extractInteractionSummaryText,
  type AnalyticsReportPayload,
  type PdfReportSectionOptions,
} from './analyticsExport';
import { formatIDR } from './posLogic';

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Triggers browser download of the multi-section Store Analytics & Customer Interaction CSV report.
 */
export function downloadAnalyticsCsvReport(report: AnalyticsReportPayload): string {
  const csvContent = buildAnalyticsCsvReport(report);
  const filename = buildReportFileSlug(report.scopeId, report.scopeLabel, 'csv');
  const blob = new Blob(['\uFEFF' + csvContent], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerBlobDownload(blob, filename);
  return filename;
}

const DEFAULT_PDF_SECTIONS: PdfReportSectionOptions = {
  includeMonthlySummary: true,
  includeTopProducts: true,
  includeInteractionLogs: true,
};

/**
 * Generates and downloads a formatted multi-page PDF report containing:
 * - Monthly Order Summaries (by store & fleet KPIs)
 * - Top-Selling Products leaderboard
 * - Daily Order Growth & Peak Activity Windows
 * - Customer Query Categories
 * - Recorded Orders & Customer Interaction Logs
 */
export function downloadAnalyticsPdfReport(
  report: AnalyticsReportPayload,
  options?: Partial<PdfReportSectionOptions>
): string {
  const sections: PdfReportSectionOptions = {
    ...DEFAULT_PDF_SECTIONS,
    ...options,
  };
  const monthLabel = sections.reportMonthLabel || report.reportMonthLabel;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const contentWidth = pageWidth - margin * 2;
  let y = margin;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 52) {
      doc.addPage();
      y = margin;
    }
  };

  let sectionCounter = 0;
  const drawSectionHeading = (title: string) => {
    sectionCounter += 1;
    ensureSpace(36);
    y += 10;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(`${sectionCounter}. ${title}`, margin, y);
    y += 6;
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.75);
    doc.line(margin, y, pageWidth - margin, y);
    y += 14;
  };

  const truncateCell = (text: string, maxWidth: number): string => {
    const lines = doc.splitTextToSize(text, maxWidth) as string[];
    const first = lines[0] ?? text;
    if (lines.length > 1) {
      return first.length > 3 ? `${first.slice(0, -3)}...` : first;
    }
    return first;
  };

  // Document Header Banner
  doc.setFillColor(79, 70, 229);
  doc.rect(0, 0, pageWidth, 76, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15.5);
  doc.text('TSNChatbot — Business Analytics & Monthly Store Report', margin, 30);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    `Scope: ${report.scopeLabel}   |   Reporting Month: ${monthLabel}`,
    margin,
    48
  );
  doc.text(
    `Trend Window: Last ${report.rangeDays} Days   |   Generated: ${report.generatedAtIso.slice(0, 16).replace('T', ' ')} UTC`,
    margin,
    62
  );
  y = 94;

  // Aggregate monthly totals
  const totalMonthlyOrders = report.monthlySummaries.reduce(
    (sum, s) => sum + s.monthlyOrders,
    0
  );
  const totalMonthlyRevenue = report.monthlySummaries.reduce(
    (sum, s) => sum + s.monthlyRevenueIDR,
    0
  );
  const topProduct = report.topSellingProducts[0];

  // Executive KPI Grid (4 boxes)
  const kpiWidth = (contentWidth - 18) / 4;
  const kpis = [
    {
      label: `Monthly Orders (${monthLabel})`,
      value: String(totalMonthlyOrders),
      sub: `${report.summary.orderGrowthPct >= 0 ? '+' : ''}${report.summary.orderGrowthPct}% recent pace`,
    },
    {
      label: 'Est. Monthly Revenue',
      value: formatIDR(totalMonthlyRevenue),
      sub: `${report.monthlySummaries.length} store(s) included`,
    },
    {
      label: 'Top-Selling Product',
      value: topProduct ? topProduct.productName : 'No sales yet',
      sub: topProduct
        ? `${topProduct.unitsSold} units · ${topProduct.revenueSharePct}% share`
        : 'Pending orders',
    },
    {
      label: 'Interaction Logs',
      value: `${report.scopedInteractions.length} logs`,
      sub: `Top: ${report.summary.topQueryLabel}`,
    },
  ];

  kpis.forEach((kpi, idx) => {
    const x = margin + idx * (kpiWidth + 6);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, y, kpiWidth, 56, 4, 4, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(truncateCell(kpi.label, kpiWidth - 14), x + 7, y + 14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.2);
    doc.setTextColor(15, 23, 42);
    doc.text(truncateCell(kpi.value, kpiWidth - 14), x + 7, y + 31);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    doc.text(truncateCell(kpi.sub, kpiWidth - 14), x + 7, y + 46);
  });
  y += 72;

  // SECTION A: Monthly Order Summaries
  if (sections.includeMonthlySummary) {
    drawSectionHeading(`Monthly Order Summaries (${monthLabel})`);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(71, 85, 105);
    doc.text('Store Bot', margin, y);
    doc.text('Orders / Mo', margin + 175, y);
    doc.text('Est. Monthly Revenue', margin + 245, y);
    doc.text('Avg Order Value', margin + 370, y);
    doc.text('Fulfillment', margin + 465, y);
    y += 12;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(30, 41, 59);
    for (const ms of report.monthlySummaries) {
      ensureSpace(16);
      doc.text(truncateCell(`${ms.storeName} (${ms.storeId})`, 168), margin, y);
      doc.text(String(ms.monthlyOrders), margin + 175, y);
      doc.text(formatIDR(ms.monthlyRevenueIDR), margin + 245, y);
      doc.text(formatIDR(ms.avgOrderValueIDR), margin + 370, y);
      doc.text(`${ms.fulfillmentRatePct}%`, margin + 465, y);
      y += 14;
    }

    // Daily Order Growth Trajectory
    drawSectionHeading(`Daily Order Growth (Last ${report.rangeDays} Days)`);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(71, 85, 105);
    doc.text('Date', margin, y);
    doc.text('Day', margin + 95, y);
    doc.text('Orders', margin + 205, y);
    doc.text('Daily Revenue (IDR)', margin + 295, y);
    y += 12;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(30, 41, 59);
    for (const pt of report.growthSeries) {
      ensureSpace(15);
      doc.text(pt.dateKey, margin, y);
      doc.text(pt.dateLabel, margin + 95, y);
      doc.text(String(pt.orders), margin + 205, y);
      doc.text(formatIDR(pt.revenueIDR), margin + 295, y);
      y += 13.5;
    }

    // Recorded Store Orders
    drawSectionHeading(`Recorded Order Ledger (${report.scopedOrders.length})`);
    if (report.scopedOrders.length === 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(100, 116, 139);
      doc.text('No recorded orders in this store scope yet.', margin, y);
      y += 14;
    } else {
      for (const ord of report.scopedOrders) {
        ensureSpace(30);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.2);
        doc.setTextColor(15, 23, 42);
        doc.text(
          truncateCell(
            `${ord.purchaseCode}  ·  ${ord.storeName}  ·  ${ord.customerName} (${formatIDR(ord.total)})`,
            contentWidth
          ),
          margin,
          y
        );
        y += 11.5;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.8);
        doc.setTextColor(71, 85, 105);
        const itemSummary = ord.items
          .map((i) => `${i.productName} x${i.quantity}`)
          .join(', ');
        const wrapped = doc.splitTextToSize(
          `Order ID: ${ord.orderId} | Status: ${ord.status} | Payment: ${ord.paymentMethodLabel} | Items: ${itemSummary}`,
          contentWidth
        ) as string[];
        doc.text(wrapped, margin, y);
        y += wrapped.length * 10 + 5;
      }
    }
  }

  // SECTION B: Top-Selling Products
  if (sections.includeTopProducts) {
    drawSectionHeading(`Top-Selling Products (${report.topSellingProducts.length} Ranked SKUs)`);
    if (report.topSellingProducts.length === 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(100, 116, 139);
      doc.text('No product sales data available in this scope.', margin, y);
      y += 14;
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(71, 85, 105);
      doc.text('#', margin, y);
      doc.text('Product', margin + 22, y);
      doc.text('Store', margin + 195, y);
      doc.text('Units', margin + 295, y);
      doc.text('Gross Revenue', margin + 340, y);
      doc.text('Share', margin + 435, y);
      doc.text('Stock', margin + 478, y);
      y += 12;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(30, 41, 59);
      for (const prod of report.topSellingProducts) {
        ensureSpace(16);
        doc.text(String(prod.rank), margin, y);
        doc.text(truncateCell(prod.productName, 166), margin + 22, y);
        doc.text(truncateCell(prod.storeName, 94), margin + 195, y);
        doc.text(String(prod.unitsSold), margin + 295, y);
        doc.text(formatIDR(prod.revenueIDR), margin + 340, y);
        doc.text(`${prod.revenueSharePct}%`, margin + 435, y);
        doc.text(String(prod.currentStock), margin + 478, y);
        y += 14;
      }
    }
  }

  // SECTION C: Customer Interaction Logs & Query Breakdown
  if (sections.includeInteractionLogs) {
    drawSectionHeading('Customer Query Categories & Peak Activity (WIB)');
    if (report.queryCategories.length === 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(100, 116, 139);
      doc.text('No customer query categories recorded for this scope yet.', margin, y);
      y += 14;
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(71, 85, 105);
      doc.text('Category', margin, y);
      doc.text('Intent Tag', margin + 175, y);
      doc.text('Logs', margin + 320, y);
      doc.text('Share', margin + 390, y);
      y += 12;

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(30, 41, 59);
      for (const cat of report.queryCategories) {
        ensureSpace(15);
        doc.text(cat.label, margin, y);
        doc.text(cat.category, margin + 175, y);
        doc.text(String(cat.count), margin + 320, y);
        doc.text(`${cat.sharePct}%`, margin + 390, y);
        y += 14;
      }
    }

    drawSectionHeading(`Customer Interaction Logs (${report.scopedInteractions.length} Archived)`);
    if (report.scopedInteractions.length === 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(100, 116, 139);
      doc.text('No archived customer interaction logs in this store scope.', margin, y);
      y += 14;
    } else {
      for (const log of report.scopedInteractions.slice(0, 30)) {
        ensureSpace(34);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(15, 23, 42);
        doc.text(
          truncateCell(
            `[${log.intentTag}] ${log.storeName} · ${log.customerName} (${log.recordId})`,
            contentWidth
          ),
          margin,
          y
        );
        y += 11;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.8);
        doc.setTextColor(51, 65, 85);
        const excerpt = extractInteractionSummaryText(log);
        const excerptLines = doc.splitTextToSize(excerpt, contentWidth) as string[];
        doc.text(excerptLines, margin, y);
        y += excerptLines.length * 9.5;
        doc.setFontSize(7.2);
        doc.setTextColor(100, 116, 139);
        doc.text(
          truncateCell(
            `${log.folderPath}${log.fileName} · ${log.createdAt.slice(0, 16).replace('T', ' ')} UTC`,
            contentWidth
          ),
          margin,
          y
        );
        y += 12;
      }
    }
  }

  // Page Numbers Footer on every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.line(margin, pageHeight - 34, pageWidth - margin, pageHeight - 34);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `TSNChatbot Business Report · ${report.scopeLabel} · ${monthLabel}`,
      margin,
      pageHeight - 20
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, pageHeight - 20, {
      align: 'right',
    });
  }

  const filename = buildReportFileSlug(report.scopeId, report.scopeLabel, 'pdf');
  const pdfBlob = doc.output('blob');
  triggerBlobDownload(pdfBlob, filename);
  return filename;
}
