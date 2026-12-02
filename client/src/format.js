let currency = 'INR';
let locale = 'en-IN';
const cache = new Map();

export function configureFormat(s) {
  currency = s.currency || 'INR';
  locale = s.locale || 'en-IN';
  cache.clear();
}

function nf(key, opts) {
  const k = `${key}|${currency}|${locale}`;
  if (!cache.has(k)) {
    try { cache.set(k, new Intl.NumberFormat(locale, opts())); }
    catch { cache.set(k, new Intl.NumberFormat('en-US', opts())); }
  }
  return cache.get(k);
}

/** Minor units (paise / cents) → "₹1,23,456.78" */
export const money = (minor, { sign = false } = {}) => {
  const s = nf('m', () => ({ style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 })).format(Math.abs(minor) / 100);
  if (minor < 0) return `−${s}`;
  return sign && minor > 0 ? `+${s}` : s;
};

/** Minor units → "₹12.4L" / "$1.2M" for axes and tight spots */
export const moneyShort = (minor) => {
  const s = nf('c', () => ({ style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 })).format(Math.abs(minor) / 100);
  return minor < 0 ? `−${s}` : s;
};

export const currencySymbol = () => nf('m', () => ({ style: 'currency', currency })).formatToParts(0).find((p) => p.type === 'currency')?.value ?? currency;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const shortDate = (iso) => { if (!iso) return ''; const [, m, d] = iso.split('-'); return `${+d} ${MONTHS[+m - 1]}`; };
export const longDate = (iso) => { if (!iso) return ''; const [y, m, d] = iso.slice(0, 10).split('-'); return `${+d} ${MONTHS[+m - 1]} ${y}`; };

export function timeAgo(sqlDate) {
  if (!sqlDate) return 'never';
  const t = new Date(sqlDate.replace(' ', 'T') + (sqlDate.includes('Z') ? '' : 'Z')).getTime();
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return longDate(new Date(t).toISOString());
}

export const pct = (x, digits = 0) => `${(x * 100).toFixed(digits)}%`;
// 'entry' → 'entries', 'match' → 'matches', 'row' → 'rows'
const pluralWord = (w) => (/[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : /(s|x|z|ch|sh)$/.test(w) ? `${w}es` : `${w}s`);
export const plural = (n, w) => `${n.toLocaleString()} ${n === 1 ? w : pluralWord(w)}`;
