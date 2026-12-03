async function request(method, url, body) {
  const res = await fetch(`/api${url}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const qs = (params = {}) => {
  const p = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '');
  return p.length ? `?${new URLSearchParams(p)}` : '';
};

export const api = {
  summary: (accountId, days) => request('GET', `/summary${qs({ accountId, days })}`),
  settings: () => request('GET', '/settings'),
  saveSettings: (s) => request('PUT', '/settings', s),

  accounts: () => request('GET', '/accounts'),
  createAccount: (a) => request('POST', '/accounts', a),
  updateAccount: (id, a) => request('PATCH', `/accounts/${id}`, a),
  deleteAccount: (id) => request('DELETE', `/accounts/${id}`),

  transactions: (params) => request('GET', `/transactions${qs(params)}`),
  createTransaction: (t) => request('POST', '/transactions', t),
  updateTransaction: (id, t) => request('PATCH', `/transactions/${id}`, t),
  deleteTransaction: (id) => request('DELETE', `/transactions/${id}`),
  bookTransaction: (id, body) => request('POST', `/transactions/${id}/book`, body),
  categories: (accountId) => request('GET', `/categories${qs({ accountId })}`),

  previewImport: (csv, mapping, dateFormat, invert) => request('POST', '/import/preview', { csv, mapping, dateFormat, invert }),
  runImport: (body) => request('POST', '/import', body),
  imports: (accountId) => request('GET', `/imports${qs({ accountId })}`),
  undoImport: (id) => request('DELETE', `/imports/${id}`),

  reconcile: (accountId) => request('GET', `/reconcile${qs({ accountId })}`),
  runMatching: (accountId) => request('POST', '/reconcile/run', { accountId }),
  match: (bankId, ledgerId) => request('POST', '/matches', { bankId, ledgerId }),
  confirm: (id) => request('POST', `/matches/${id}/confirm`),
  confirmAll: (accountId, minScore) => request('POST', '/matches/confirm-all', { accountId, minScore }),
  unmatch: (id) => request('DELETE', `/matches/${id}`),
  rejected: (accountId) => request('GET', `/rejected${qs({ accountId })}`),
  restoreRejected: (bankId, ledgerId) => request('DELETE', `/rejected/${bankId}/${ledgerId}`),

  activity: () => request('GET', '/activity'),
  resetDemo: () => request('POST', '/demo/reset'),
  clearAll: () => request('POST', '/demo/clear'),
  exportUrl: (accountId) => `/api/export${qs({ accountId })}`,
  transactionsExportUrl: (params) => `/api/transactions/export${qs(params)}`,
};
