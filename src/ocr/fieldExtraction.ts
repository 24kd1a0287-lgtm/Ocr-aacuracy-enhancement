/** Field extraction tuned for Indian FSSAI / Legal Metrology label text. */

export interface ExtractedFields {
  mrp?: string;
  netQuantity?: string;
  mfgDate?: string;
  expiryDate?: string;
  manufacturer?: string;
  address?: string;
  batch?: string;
}

const NOISE_ALNUM = /^[|/[\]{}()«»°"'`^~*_=+]+$/;

/** Clean a raw OCR line: drop punctuation-only junk, normalize spacing. */
export function cleanLine(line: string): string {
  let s = line.replace(/\s+/g, ' ').trim();
  if (NOISE_ALNUM.test(s)) return '';
  // collapse common OCR misreads inside words of digits/units
  s = s.replace(/₹/g, '₹ ').replace(/\s{2,}/g, ' ');
  return s.trim();
}

/** Fix typical digit/letter confusions in currency + quantity contexts. */
function fixDigitConfusions(s: string): string {
  return s
    .replace(/[O0o]([0-9])/g, '0$1')
    .replace(/([0-9])[Oo]/g, '$10')
    .replace(/[Il|]([0-9])/g, '1$1')
    .replace(/([0-9])[Il|]/g, '$11')
    .replace(/[Ss]([0-9])/g, '5$1')
    .replace(/([0-9])[Ss]/g, '$15');
}

/** Recognize ₹, Rs., RS, INR, "Rupees" — normalizes to a canonical MRP string. */
export function extractMRP(text: string): string | undefined {
  const patterns = [
    /(?:MRP|Max\.?\s*Retail\s*Price|M\.?R\.?P\.?)\s*[:-–]?\s*(?:₹|rs\.?|inr|rupees)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:\/-|\/-\s*|\.00)?\s*(?:inclusive\s*of\s*all\s*taxes)?/i,
    /(?:₹|rs\.?|inr|rupees)\s*[:-–]?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:\/-)?/i,
    /([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:\/-)\s*(?:only)?/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const raw = m[1].replace(/,/g, '');
      const num = parseFloat(raw);
      if (Number.isFinite(num) && num > 0 && num < 10000000) {
        return `₹${num.toFixed(2).replace(/\.00$/, '')}`;
      }
    }
  }
  return undefined;
}

const QTY_UNITS = 'ml|l|litre|liter|ltr|g|gm|gram|grams|kg|kgs|mg|mcg|iu|units?|pcs|pieces|nos|count|tablets?|capsules?|sachets?|servings?|drops';

export function extractNetQuantity(text: string): string | undefined {
  const patterns = [
    new RegExp(`(?:net\\s*(?:qty|quantity|wt|weight)|net\\s*content|net\\s*contents|content[s]?)\\s*[:\\-–]?\\s*([0-9][0-9,.]*)\\s*(${QTY_UNITS})\\b`, 'i'),
    new RegExp(`\\b([0-9][0-9,.]*)\\s*(${QTY_UNITS})\\b`, 'i'),
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      let num = fixDigitConfusions(m[1]).replace(/,/g, '');
      if (num.endsWith('.')) num = num.slice(0, -1);
      const unit = m[2].toLowerCase().replace(/^litre$/, 'L').replace(/^liter$/, 'L');
      if (Number.isFinite(parseFloat(num)) && parseFloat(num) > 0) {
        return `${num} ${unit.toUpperCase() === 'L' ? 'L' : unit}`;
      }
    }
  }
  return undefined;
}

/** Recognize DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, "Jan 2026", "06/2026", "2026-06-01". */
export function extractDates(text: string): { mfgDate?: string; expiryDate?: string } {
  const result: { mfgDate?: string; expiryDate?: string } = {};
  const lower = text.toLowerCase();

  const dateRe = /(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/g;
  const monthYearRe = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[\s,./-]?'?\s*(\d{2,4})\b/g;
  const mmYYYYRe = /\b(0?[1-9]|1[0-2])\s*[-/]\s*(20\d{2}|\d{2})\b/g;

  const mfgIdx = Math.max(
    lower.search(/\b(mfg|mfged|mfd|mkd|manufactur(?:ed|ing)?\s*(?:on|date)?|packed\s*(?:on|date)?|batch)/),
    0
  );
  const expIdx = lower.search(/\b(exp|expiry|expd?|use\s*by|best\s*before|best\s*before\s*end|bb|consumption)/);
  const hasMfg = expIdx !== -1 && mfgIdx !== undefined;
  const mfgFound = lower.slice(0, expIdx === -1 ? lower.length : expIdx).search(/\b(mfg|mfd|mkd|manufactur|packed)/) !== -1;

  const collect = (re: RegExp, source: string) => {
    const out: { idx: number; value: string }[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) out.push({ idx: m.index, value: m[0] });
    return out;
  };

  const dates = collect(dateRe, text);
  const monthYears = collect(monthYearRe, lower);
  const mmYYYY = collect(mmYYYYRe, lower);
  const allDates = [...dates, ...monthYears, ...mmYYYY].sort((a, b) => a.idx - b.idx);

  // The date normally FOLLOWS its keyword ("MFD: 06/2026"); prefer the nearest
  // candidate after the anchor, falling back to the nearest overall.
  const pickNear = (anchor: number): string | undefined => {
    if (allDates.length === 0 || anchor === -1) return undefined;
    const after = allDates.filter((d) => d.idx >= anchor);
    const pool = after.length > 0 ? after : allDates;
    let best = pool[0];
    let bestDist = Math.abs(pool[0].idx - anchor);
    for (const item of pool) {
      const d = Math.abs(item.idx - anchor);
      if (d < bestDist) {
        best = item;
        bestDist = d;
      }
    }
    return bestDist < 120 ? best.value : undefined;
  };

  if (mfgFound) {
    const anchor = lower.search(/\b(mfg|mfd|mkd|manufactur|packed)/);
    result.mfgDate = pickNear(anchor);
  }
  if (expIdx !== -1) {
    result.expiryDate = pickNear(expIdx);
  }
  // if only one date visible and no label keyword, treat it by order: first mfg, last expiry
  if (!result.mfgDate && !result.expiryDate) {
    if (allDates.length === 1) result.expiryDate = allDates[0].value;
    else if (allDates.length >= 2) {
      result.mfgDate = allDates[0].value;
      result.expiryDate = allDates[allDates.length - 1].value;
    }
  }
  void hasMfg;
  return result;
}

export function extractBatch(text: string): string | undefined {
  const m = text.match(/\b(batch|lot|b\.?no\.?|batch\s*no\.?)\s*[:-–]?\s*([A-Z0-9][A-Z0-9\-/]{2,})/i);
  return m ? m[2] : undefined;
}

const STATE_KEYWORDS = ['india', 'gujarat', 'maharashtra', 'delhi', 'punjab', 'haryana', 'rajasthan', 'tamil nadu', 'karnataka', 'kerala', 'andhra pradesh', 'telangana', 'uttar pradesh', 'west bengal', 'madhya pradesh', 'assam', 'bihar', 'odisha', 'goa', 'nagar', 'district', 'taluka', 'village', 'survey', 'plot', 'sector', 'industrial', 'estate', 'phase', 'road', 'street', 'mumbai', 'ahmedabad', 'pune', 'surat', 'jaipur', 'lucknow', 'bengaluru', 'bangalore', 'chennai', 'kolkata', 'hyderabad', 'noida', 'gurgaon'];

/** Manufacturer name + address: pick lines near "Mkt by"/"Mfd by"/company suffixes. */
export function extractManufacturer(text: string): { manufacturer?: string; address?: string } {
  const lines = text
    .split(/\n+/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 3 && !NOISE_ALNUM.test(l));

  const anchorRe = /\b(mfd\s*by|mfld\s*by|mfgd\s*by|mfd\.?\s*by|manufactured\s*by|mktd\s*by|marketed\s*by|mkt\.?\s*by|packed\s*by|regd\.?\s*office|reg\.?\s*office|customer\s*care|contact)\b/i;
  const companyRe = /\b(pvt\.?|private|ltd\.?|limited|llp|industries|enterprises|foods|products|pharma|healthcare|beverages|dairy|agro|traders|company|co\.?)\b/i;

  let manufacturer: string | undefined;
  const addressLines: string[] = [];
  let capturing = false;

  for (const line of lines) {
    const anchor = line.match(anchorRe);
    if (anchor) {
      const after = line.slice((anchor.index ?? 0) + anchor[0].length).replace(/^[:\-–\s]+/, '').trim();
      if (after.length > 2) {
        if (!manufacturer && (companyRe.test(after) || /^[A-Z]/.test(after))) manufacturer = after;
        else addressLines.push(after);
      }
      capturing = true;
      continue;
    }
    if (capturing && line.length > 3) {
      if (!manufacturer && companyRe.test(line) && !/[0-9]{5,6}/.test(line)) {
        manufacturer = line;
      } else {
        addressLines.push(line);
      }
    }
  }

  // also capture lines that name a place even without an anchor keyword
  const addressScored = addressLines.filter((l) => {
    const lower = l.toLowerCase();
    return STATE_KEYWORDS.some((k) => lower.includes(k)) || /\b\d{6}\b/.test(l) || /\b\d{3,}\s*,?\s*(?:road|street|sector|phase)/i.test(l);
  });
  const address = (addressScored.length > 0 ? addressScored : addressLines)
    .slice(0, 4)
    .join(', ')
    .replace(/,\s*,/g, ',')
    .replace(/^[,\s]+|[,\s]+$/g, '');
  return { manufacturer, address: address.length > 5 ? address : undefined };
}

export function extractFields(text: string): ExtractedFields {
  const dates = extractDates(text);
  const { manufacturer, address } = extractManufacturer(text);
  return {
    mrp: extractMRP(text),
    netQuantity: extractNetQuantity(text),
    batch: extractBatch(text),
    ...dates,
    manufacturer,
    address,
  };
}

/** Merge two extraction results preferring non-empty, higher-confidence values. */
export function mergeFields(target: ExtractedFields, incoming: ExtractedFields): ExtractedFields {
  const out = { ...target };
  for (const key of Object.keys(incoming) as (keyof ExtractedFields)[]) {
    const v = incoming[key];
    if (v && !out[key]) out[key] = v;
    else if (v && out[key] && v.length > out[key]!.length && key !== 'mrp') out[key] = v;
  }
  return out;
}
