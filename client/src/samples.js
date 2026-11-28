// Two sample files that belong together: a bank statement (HDFC-style: preamble lines, DD/MM/YY dates,
// separate withdrawal/deposit columns) and a ledger export (ISO dates, one signed amount column).
// Importing both into the same account shows the matcher pairing them up live.

const pad = (n) => String(n).padStart(2, '0');
const ago = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
const dmy = (n) => { const d = ago(n); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)}`; };
const ymd = (n) => { const d = ago(n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

export function sampleBankCSV() {
  const rows = [
    [5, 'NEFT CR-HDFC0004411-AURORA DESIGNS-INV2001', '', '', '1,45,000.00'],
    [4, 'UPI/883311204/FRESHMART GROCERS/PAYMENT', '', '2,340.00', ''],
    [4, 'ACH DR-ZOHO CORPORATION-SUBSCRIPTION', '', '8,260.00', ''],
    [3, 'RTGS CR-MERIDIAN HEALTHCARE PVT LTD-UTR778120931', '', '', '3,20,500.00'],
    [2, 'CHQ PAID-004512-HARBOR PRINTERS', '004512', '18,900.00', ''],
    [2, 'NEFT DR-CLOUDNINE COWORKING-RENT', '', '45,000.00', ''],
    [1, 'IMPS-55120934-COURIERX LOGISTICS', '', '3,150.00', ''],
    [1, 'CHRG: SMS ALERT CHGS', '', '17.70', ''],
  ];
  return [
    'HDFC BANK LTD',
    'Statement of account — sample',
    'Account No: XXXXXXXX4521,,,,,,',
    'Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance',
    ...rows.map(([d, n, ref, w, dep]) => `${dmy(d)},${n},${ref},${dmy(d)},"${w}","${dep}",`),
  ].join('\n');
}

export function sampleLedgerCSV() {
  const rows = [
    [6, 'Invoice #2001 — Aurora Designs', 'SI-2001', '1,45,000.00', 'Sales'],
    [4, 'Zoho One subscription', 'PV-881', '-8,260.00', 'Software'],
    [3, 'Invoice #2002 — Meridian Healthcare', 'SI-2002', '3,20,500.00', 'Sales'],
    [4, 'Harbor Printers (cheque 004512)', '004512', '-18,900.00', 'Marketing'],
    [2, 'Coworking rent — CloudNine', 'PV-884', '-45,000.00', 'Rent'],
    [1, 'CourierX Logistics shipment', 'PV-885', '-3,150.00', 'Logistics'],
    [1, 'FreshMart groceries (pantry)', 'PV-886', '-2,430.00', 'Office'],
    [0, 'Invoice #2003 — Aurora Designs', 'SI-2003', '60,000.00', 'Sales'],
  ];
  return [
    'Date,Particulars,Voucher No,Amount,Category',
    ...rows.map(([d, p, v, a, c]) => `${ymd(d)},${p},${v},"${a}",${c}`),
  ].join('\n');
}

export function downloadText(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
