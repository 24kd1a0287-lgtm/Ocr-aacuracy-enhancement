import type { ExtractedFields } from '@/ocr/fieldExtraction';

export interface ComplianceCheck {
  id: string;
  label: string;
  status: 'pass' | 'fail' | 'warn';
  detail: string;
}

export interface ComplianceReport {
  checks: ComplianceCheck[];
  score: number;
  summary: string;
}

function checkMRP(v?: string): ComplianceCheck {
  if (!v) return { id: 'mrp', label: 'MRP declared', status: 'fail', detail: 'No MRP found. Legal Metrology requires a clearly printed MRP (₹, Rs. or INR).' };
  const ok = /₹|rs\.?|inr/i.test(v);
  return ok
    ? { id: 'mrp', label: 'MRP declared', status: 'pass', detail: `Found ${v}` }
    : { id: 'mrp', label: 'MRP declared', status: 'warn', detail: `Found "${v}" but currency symbol is unclear.` };
}

function checkNetQty(v?: string): ComplianceCheck {
  if (!v) return { id: 'net', label: 'Net quantity', status: 'fail', detail: 'Net quantity with a standard unit (g, ml, kg, L) is mandatory.' };
  return { id: 'net', label: 'Net quantity', status: 'pass', detail: `Found ${v}` };
}

function checkDates(mfg?: string, exp?: string): ComplianceCheck {
  if (!mfg && !exp)
    return { id: 'dates', label: 'Manufacturing / expiry dates', status: 'fail', detail: 'Neither a manufacturing date nor an expiry / best-before date was found.' };
  if (!mfg) return { id: 'dates', label: 'Manufacturing / expiry dates', status: 'warn', detail: `Expiry found (${exp}) but manufacturing date is missing.` };
  if (!exp) return { id: 'dates', label: 'Manufacturing / expiry dates', status: 'warn', detail: `Manufacturing date found (${mfg}) but expiry / best-before is missing.` };
  return { id: 'dates', label: 'Manufacturing / expiry dates', status: 'pass', detail: `Mfg ${mfg} · Exp ${exp}` };
}

function checkManufacturer(mfg?: string, addr?: string): ComplianceCheck {
  if (!mfg && !addr)
    return { id: 'mfr', label: 'Manufacturer name & address', status: 'fail', detail: 'No manufacturer name or address detected on the label.' };
  if (!addr)
    return { id: 'mfr', label: 'Manufacturer name & address', status: 'warn', detail: `Manufacturer "${mfg}" found but the address could not be read.` };
  return { id: 'mfr', label: 'Manufacturer name & address', status: 'pass', detail: `${mfg ?? 'Name on label'} — ${addr.slice(0, 80)}${addr.length > 80 ? '…' : ''}` };
}

function checkBatch(batch?: string): ComplianceCheck {
  if (!batch)
    return { id: 'batch', label: 'Batch / lot number', status: 'warn', detail: 'Batch or lot number was not clearly detected (required for pre-packaged goods).' };
  return { id: 'batch', label: 'Batch / lot number', status: 'pass', detail: `Batch ${batch}` };
}

export function runCompliance(fields: ExtractedFields): ComplianceReport {
  const checks = [
    checkMRP(fields.mrp),
    checkNetQty(fields.netQuantity),
    checkDates(fields.mfgDate, fields.expiryDate),
    checkManufacturer(fields.manufacturer, fields.address),
    checkBatch(fields.batch),
  ];
  const passCount = checks.filter((c) => c.status === 'pass').length;
  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const score = Math.round(((passCount + warnCount * 0.5) / checks.length) * 100);
  const summary =
    score >= 80
      ? 'Label looks largely compliant — review the warnings below.'
      : score >= 40
        ? 'Several mandatory declarations are missing or unreadable.'
        : 'The label is missing most mandatory declarations, or the photo needs to be sharper.';
  return { checks, score, summary };
}
